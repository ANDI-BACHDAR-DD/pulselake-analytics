import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServer, asUser } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { insertEvents } from "@/lib/events";
import { admin, createProject, event, failsWith, signUp } from "./support/fixtures";

let owner: string;
let project: string;
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const monthName = (d: Date) => `event_logs_${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const partitionOf = async (id: string) => (await admin<{ name: string }[]>`select c.relname as name from pulselake.event_logs e join pg_class c on c.oid = e.tableoid where e.project_id = ${id}`).map((r) => r.name);
const names = async () => (await admin<{ partition_name: string }[]>`select partition_name from pulselake_private.partitions()`).map((r) => r.partition_name);
const retention = async (dryRun: boolean) => (await asServer((tx) => tx.execute<{ dropped_partitions: string[]; dropped_rows: string; deleted_rows: string; reclaimed_bytes: string }>(sql`select * from pulselake_private.run_retention(${dryRun})`)))[0]!;

beforeAll(async () => {
  owner = (await signUp()).id;
  project = await createProject(owner);
});
afterAll(() => admin.end());

describe("partitions", () => {
  it("covers the previous month, this month and the next two, plus a default", async () => {
    const now = new Date();
    const expected = [-1, 0, 1, 2].map((i) => monthName(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1))));
    expect((await names()).sort()).toEqual([...expected, "event_logs_default"].sort());
    // Running it again changes nothing.
    const [row] = await asServer((tx) => tx.execute<{ created: number }>(sql`select pulselake_private.ensure_partitions(2) as created`));
    expect(row?.created).toBe(0);
  });

  it("routes an event to its month", async () => {
    const id = await createProject(owner);
    const at = new Date();
    await asServer((tx) => insertEvents(tx, [{ projectId: id, rows: [event(at)] }]));
    expect(await partitionOf(id)).toEqual([monthName(at)]);
  });

  it("reads only the partition the time range needs", async () => {
    const plan = await admin.unsafe(`explain select count(*) from pulselake.event_logs where occurred_at >= date_trunc('month', now()) and occurred_at < now()`);
    const text = plan.map((r) => String(Object.values(r)[0])).join("\n");
    // now() is known only when the query starts, so PostgreSQL prunes then and reports what it skipped.
    expect(text).toMatch(/Subplans Removed: [3-9]/);
  });

  it("catches an event outside every month, then moves it when that month gets a partition", async () => {
    const id = await createProject(owner);
    const at = new Date(Date.UTC(2031, 4, 15));
    await asServer((tx) => insertEvents(tx, [{ projectId: id, rows: [event(at)] }]));
    expect(await partitionOf(id)).toEqual(["event_logs_default"]);
    await admin`select pulselake_private.create_month_partition('2031-05-20')`;
    expect(await partitionOf(id)).toEqual(["event_logs_2031_05"]);
    await admin`drop table pulselake_partitions.event_logs_2031_05`;
  });

  it("gives every partition a BRIN index and closed row-level security", async () => {
    const rows = await admin<{ name: string; rls: boolean; brin: string | null }[]>`
      select c.relname as name, c.relrowsecurity as rls,
             (select ic.reloptions::text from pg_index i join pg_class ic on ic.oid = i.indexrelid join pg_am am on am.oid = ic.relam where i.indrelid = c.oid and am.amname = 'brin') as brin
      from pg_class c join pulselake_private.partitions() p on p.relid = c.oid`;
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row).toMatchObject({ rls: true, brin: expect.stringContaining("autosummarize=on") });
  });
});

describe("partition_stats", () => {
  it("counts only the caller's events and refuses other people's projects", async () => {
    const id = await createProject(owner);
    await asServer((tx) => insertEvents(tx, [{ projectId: id, rows: [event(new Date()), event(new Date())] }]));
    const stats = (user: string) => asUser(user, (tx) => tx.execute<{ project_rows: string; total_rows: string; brin_bytes: string }>(sql`select * from pulselake_private.partition_stats(${id})`));
    const rows = await stats(owner);
    expect(rows.reduce((sum, r) => sum + Number(r.project_rows), 0)).toBe(2);
    expect(rows.every((r) => Number(r.total_rows) >= Number(r.project_rows) && Number(r.brin_bytes) > 0)).toBe(true);
    expect(await failsWith(stats((await signUp()).id))).toBe("42501");
  });
});

describe("retention", () => {
  it("drops whole months past the longest retention and deletes the rest row by row", async () => {
    const short = await createProject(owner, 7);
    const long = await createProject(owner, 90);
    const old = new Date(Date.UTC(2025, 0, 10));
    await admin`select pulselake_private.create_month_partition('2025-01-01')`;
    await asServer(async (tx) => {
      await insertEvents(tx, [{ projectId: long, rows: [event(old), event(old), event(daysAgo(20)), event(daysAgo(1))] }]);
      await insertEvents(tx, [{ projectId: short, rows: [event(daysAgo(20)), event(daysAgo(1))] }]);
    });

    const plan = await retention(true);
    expect(plan.dropped_partitions).toEqual(["event_logs_2025_01"]);
    expect([Number(plan.dropped_rows), Number(plan.deleted_rows)]).toEqual([2, 1]);
    expect(await names()).toContain("event_logs_2025_01");

    // The real run does exactly what the dry run said.
    expect(await retention(false)).toEqual(plan);
    expect(await names()).not.toContain("event_logs_2025_01");
    // 20 days old: kept for the 90-day project, gone for the 7-day one, although they shared a partition.
    expect(await partitionOf(long)).toHaveLength(2);
    expect(await partitionOf(short)).toHaveLength(1);

    const [run] = await admin`select * from pulselake_private.retention_runs order by id desc limit 1`;
    expect(run).toMatchObject({ dropped_partitions: ["event_logs_2025_01"], dropped_rows: "2", deleted_rows: "1" });
    expect(Number(run?.reclaimed_bytes)).toBeGreaterThan(0);
  });

  it("does not drop a month only to create it again", async () => {
    // Nobody keeps more than 7 days here, so last month is needed only during the first week of this one.
    await admin.begin(async (tx) => {
      await tx`delete from pulselake.projects`;
      await tx`insert into pulselake.projects (owner_id, name, slug, retention_days) values (${owner}, 'short', 'short-only', 7)`;
      await tx`select * from pulselake_private.run_retention(false)`;
      await tx`select pulselake_private.ensure_partitions(2)`;
      const [again] = await tx`select * from pulselake_private.run_retention(true)`;
      expect(again).toMatchObject({ dropped_partitions: [] });
      const [row] = await tx`select pulselake_private.ensure_partitions(2) as created`;
      expect(row?.created).toBe(0);
      throw new Error("undo");
    }).catch((error: Error) => { if (error.message !== "undo") throw error; });
  });

  it("removes a deleted project's events", async () => {
    const id = await createProject(owner);
    await asServer((tx) => insertEvents(tx, [{ projectId: id, rows: [event(new Date())] }]));
    await asUser(owner, (tx) => tx.delete(projects).where(eq(projects.id, id)));
    expect(await partitionOf(id)).toEqual([]);
    expect(await partitionOf(project)).toEqual([]);
  });
});
