import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRESET_QUERIES } from "@/lib/demo/data";
import { asServer } from "@/lib/db/client";
import { dryRun, MAX_ROWS, runQuery, runUnchecked } from "@/lib/sql/run";
import { generateTraffic } from "@/lib/telemetry/generate";
import { toRow } from "@/lib/events";
import { sql as query } from "drizzle-orm";
import { admin, createProject, event, failsWith, signUp, store } from "./support/fixtures";

let ana: string;
let ben: string;
let anas: string;
let bens: string;
const DENIED = "42501";
const HOUR = 3_600_000;

beforeAll(async () => {
  ana = (await signUp("Ana")).id;
  ben = (await signUp("Ben")).id;
  anas = await createProject(ana);
  bens = await createProject(ben);
  await store(anas, generateTraffic({ now: new Date(), days: 3, total: 1200, seed: 7 }).events.map(toRow));
  await store(bens, [event(new Date(Date.now() - HOUR), { service: "bens-secret-service", metadata: { token: "ben" } })]);
});
afterAll(() => admin.end());

const run = (sql: string) => runQuery(ana, anas, sql);
/** Skips the parser, as if an attacker had found a way past it. */
const raw = (sql: string) => runUnchecked(ana, anas, sql);
const failure = async (promise: Promise<unknown>) => promise.then(() => undefined, (e: { code: string; message: string; hint?: string; position?: number }) => e);

describe("running a query", () => {
  it.each(PRESET_QUERIES.map((p) => [p.title, p.sqlQuery]))("runs the preset %s", async (_, sql) => {
    const { columns, rows, truncated } = await run(sql);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.length === columns.length)).toBe(true);
    expect(truncated).toBe(false);
  });

  it("keeps column order, repeated names, nulls and every digit", async () => {
    const { columns, rows } = await run(`select 9007199254740993::bigint as "2", 0.1::numeric(20,10) as "1", null as x, 'a' as x, true as ok, '2026-01-02 03:04:05+07'::timestamptz as t, '{"a": [1]}'::jsonb as j`);
    expect(columns).toEqual([
      { name: "2", kind: "number" }, { name: "1", kind: "number" }, { name: "x", kind: "text" }, { name: "x", kind: "text" },
      { name: "ok", kind: "boolean" }, { name: "t", kind: "time" }, { name: "j", kind: "json" },
    ]);
    expect(rows).toEqual([["9007199254740993", "0.1000000000", null, "a", "true", "2026-01-01T20:04:05+00:00", '{"a": [1]}']]);
  });

  it(`stops at ${MAX_ROWS} rows and says so`, async () => {
    expect(await run("select * from event_logs")).toMatchObject({ truncated: true, rows: { length: MAX_ROWS } });
    expect(await run(`select * from event_logs limit ${MAX_ROWS}`)).toMatchObject({ truncated: false, rows: { length: MAX_ROWS } });
  });

  it("explains mistakes the way PostgreSQL does, with a position", async () => {
    expect(await failure(run("select latency from event_logs"))).toMatchObject({ code: "42703", message: 'Column "latency" does not exist.', position: 8 });
    expect(await failure(run("select service form event_logs where"))).toMatchObject({ code: "42601" });
    expect(await failure(run("select 1 / 0"))).toMatchObject({ code: "22012" });
  });

  it("checks a query without running it", async () => {
    expect(await dryRun(ana, anas, "select 1 / count(*) from event_logs;")).toBe("select 1 / count(*) from event_logs");
    expect(await failure(dryRun(ana, anas, "select nope from event_logs"))).toMatchObject({ code: "42703" });
  });

  it("refuses a project that belongs to someone else", async () => {
    expect(await failure(runQuery(ana, bens, "select 1"))).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("what the database refuses by itself, without the parser", () => {
  const count = async (sql: string) => Number((await raw(sql)).rows[0]![0]);

  it("shows only the chosen project, whatever the query filters on", async () => {
    expect(await count("select count(*) from event_logs")).toBe(1200);
    expect(await count(`select count(*) from event_logs where project_id = '${bens}' or service = 'bens-secret-service'`)).toBe(0);
  });

  it("does not take the project, the user or the role from a setting", async () => {
    expect(await count(`select count(*) from event_logs, (select set_config('app.user_id', '${ben}', false), set_config('app.project_id', '${bens}', false)) s where project_id <> '${anas}'`)).toBe(0);
    for (const role of ["pulselake_app", "pulselake_member", "none", "postgres"]) {
      // PostgreSQL does not allow a change of role inside a SECURITY DEFINER function, even back to the role that logged in.
      expect(await failsWith(raw(`select set_config('role', '${role}', false)`))).toBe(DENIED);
    }
    expect(await failsWith(raw("select query_to_xml('set role pulselake_app', true, true, '')"))).toBeDefined();
    expect(await failsWith(raw("select set_config('session_authorization', 'postgres', false)"))).toBe(DENIED);
  });

  it.each([
    "select * from pulselake.projects", "select * from pulselake.profiles", "select key_hash from pulselake.api_keys", "select * from pulselake_partitions.event_logs_default",
    "select * from pulselake_private.sandbox_sessions", "select * from auth.users", `select pulselake_private.open_sandbox('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000')`,
    "select pulselake_private.storage_bytes()", "select * from pulselake_private.run_retention(false)", "select pg_read_file('/etc/passwd')",
    "select query_to_xml('select * from pulselake.projects', true, true, '')",
  ])("denies %s", async (sql) => expect(await failsWith(raw(sql))).toBe(DENIED));

  it("refuses every kind of write", async () => {
    for (const sql of ["delete from event_logs returning id", "with gone as (delete from event_logs returning id) select * from gone", "select * into stolen from event_logs", "select * from event_logs for update"]) {
      expect(await failsWith(raw(sql))).toBeDefined();
    }
    expect(await failsWith(raw("select set_config('transaction_read_only', 'off', true)"))).toBe("25001");
    expect(await count("select count(*) from event_logs")).toBe(1200);
  });

  it("refuses a second statement", async () => {
    expect(await failsWith(raw("select 1; delete from pulselake.event_logs"))).toBe("42601");
  });

  it("stops a slow query after five seconds, and one that would fill the disk before it starts", async () => {
    const startedAt = performance.now();
    expect(await failsWith(raw("select set_config('statement_timeout', '0', false), pg_sleep(20)"))).toBe("57014");
    expect(performance.now() - startedAt).toBeLessThan(7000);
    expect(await failure(run("select count(*) from generate_series(1, 2000000000)"))).toMatchObject({ code: "PL001" });
  });

  it("leaves no trace on the connection or in the table", async () => {
    const settings = () => asServer((tx) => tx.execute(query`select current_setting('statement_timeout') as t, current_setting('search_path') as p, current_setting('transaction_read_only') as r, current_setting('app.user_id', true) as u, current_user::text as me`));
    // Enough parallel requests to touch every pooled connection.
    // allSettled: with a limit of 1 ms, a query on a busy machine may stop itself. What matters is the next user of the connection.
    await Promise.allSettled(Array.from({ length: 12 }, () => raw(`select set_config('statement_timeout', '1ms', false), set_config('search_path', 'evil', false), set_config('default_transaction_read_only', 'on', false), set_config('app.user_id', '${ben}', false)`)));
    for (const [row] of await Promise.all(Array.from({ length: 12 }, settings))) expect(row).toMatchObject({ t: "0", r: "off", me: "pulselake_app" });
    for (const [row] of await Promise.all(Array.from({ length: 12 }, settings))) { expect(row!.p).not.toBe("evil"); expect(row!.u ?? "").toBe(""); }
    expect(await admin`select * from pulselake_private.sandbox_sessions`).toHaveLength(0);
  });

  it("keeps two people's queries apart when they run at the same time", async () => {
    const both = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? runQuery(ana, anas, "select count(*) from event_logs") : runQuery(ben, bens, "select count(*) from event_logs"))));
    expect(both.map((r) => r.rows[0]![0])).toEqual(Array.from({ length: 10 }, (_, i) => (i % 2 ? "1200" : "1")));
  });
});
