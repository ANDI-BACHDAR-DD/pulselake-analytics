import { createHash, createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRule, loadAlerts } from "@/lib/alerts/rules";
import { asServer } from "@/lib/db/client";
import { admit } from "@/lib/ingest/buffer";
import { redis } from "@/lib/redis";
import { indexSavings, loadStorage, setRetention, type PartitionStat } from "@/lib/storage";
import { formatDuration } from "@/lib/utils";
import { admin, countEvents, createProject, event, signUp, store } from "./support/fixtures";

const { POST: alerts } = await import("@/app/api/workers/alerts/route");
const { POST: maintenance } = await import("@/app/api/workers/maintenance/route");
const DAY = 86_400_000;
let ana: string;
let qstash: Server;
let calls: { url: string; cron: string | undefined; id: string | undefined; token: string | undefined }[] = [];
let answer = 200;

const b64 = (data: string | Buffer) => Buffer.from(data).toString("base64url");
/** Signs a request the way QStash does. */
function signed(path: string, key = "sig_current") {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "Upstash", sub: `https://pulselake.test${path}`, exp: now + 300, nbf: now - 5, iat: now, jti: "1", body: b64(createHash("sha256").update("{}").digest()) };
  const head = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
  return new Request(`https://pulselake.test${path}`, { method: "POST", body: "{}", headers: { "upstash-signature": `${head}.${createHmac("sha256", key).update(head).digest("base64url")}` } });
}

beforeAll(async () => {
  qstash = createServer((req, res) => {
    const header = (name: string) => req.headers[name] as string | undefined;
    calls.push({ url: decodeURIComponent(req.url ?? ""), cron: header("upstash-cron"), id: header("upstash-schedule-id"), token: header("authorization") });
    res.writeHead(answer, { "content-type": "application/json" }).end(JSON.stringify(answer === 200 ? { scheduleId: header("upstash-schedule-id") } : { error: "no" }));
  }).listen(0);
  process.env.QSTASH_TOKEN = "test-token";
  process.env.QSTASH_URL = `http://127.0.0.1:${(qstash.address() as AddressInfo).port}`;
  ana = (await signUp()).id;
});
beforeEach(async () => { await redis()!.flushall(); calls = []; answer = 200; });
afterAll(async () => { qstash.close(); await admin.end(); });

describe("the alerts job", () => {
  it("refuses callers that are not QStash", async () => {
    for (const [post, path] of [[alerts, "/api/workers/alerts"], [maintenance, "/api/workers/maintenance"]] as const) {
      expect((await post(new Request(`https://pulselake.test${path}`, { method: "POST", body: "{}" }))).status).toBe(401);
      expect((await post(signed(path, "someone-else"))).status).toBe(401);
      expect((await post(signed("/api/workers/flush"))).status).toBe(401);
    }
  });
  it("stores what is buffered, then checks every project", async () => {
    const project = await createProject(ana);
    await createRule(ana, project, { metric: "EVENT_COUNT", threshold: 2, windowMinutes: 5 });
    await admit(redis()!, project, [event(new Date()), event(new Date()), event(new Date())]);
    const response = await alerts(signed("/api/workers/alerts"));
    expect(await response.json()).toMatchObject({ ok: true, stored: 3, opened: 1 });
    expect((await loadAlerts(ana, project)).incidents).toMatchObject([{ status: "FIRING", observedValue: 3 }]);
  });
});

describe("the maintenance job", () => {
  it("removes expired events and old counters, and records the run", async () => {
    const project = await createProject(ana, 30);
    await store(project, [event(new Date(Date.now() - 20 * DAY)), event(new Date())]);
    expect((await loadStorage(ana, project)).older).toEqual({ 7: 1, 30: 0, 90: 0 });
    await setRetention(ana, project, 7);
    await admin`insert into pulselake_private.rate_limits (key, window_start) values ('old', now() - interval '3 days'), ('new', now())`;

    const result = await (await maintenance(signed("/api/workers/maintenance"))).json();
    expect(result).toMatchObject({ ok: true, deletedRows: 1, prunedCounters: 1 });
    expect(await countEvents(project)).toBe(1);
    const { runs, partitions } = await loadStorage(ana, project);
    expect(runs[0]).toMatchObject({ deletedRows: 1 });
    expect(partitions.reduce((n, p) => n + p.projectRows, 0)).toBe(1);
  });
  it("lets only the owner change retention", async () => {
    const project = await createProject(ana);
    await expect(setRetention((await signUp()).id, project, 7)).rejects.toMatchObject({ status: 404 });
  });
  it("cannot be asked to prune by a signed-in person's role", async () => {
    await expect(asServer(async (tx) => { await tx.execute(sql`set local role pulselake_member`); await tx.execute(sql`select pulselake_private.prune_rate_limits()`); })).rejects.toMatchObject({ cause: { code: "42501" } });
  });
});

describe("the schedules", () => {
  it("are set once a day, and again after a failure", async () => {
    const { ensureSchedules } = await import("@/lib/qstash");
    answer = 401;
    expect(await ensureSchedules()).toBe("failed");
    answer = 200;
    calls = [];
    expect(await ensureSchedules()).toBe("done");
    expect(await ensureSchedules()).toBe("known");
    expect(calls.map(({ url, cron, id }) => [url.replace(/^.*\/schedules\//, ""), cron, id])).toEqual([
      ["https://pulselake.test/api/workers/alerts", "*/10 * * * *", "pulselake-alerts"],
      ["https://pulselake.test/api/workers/maintenance", "17 3 * * *", "pulselake-maintenance"],
    ]);
  });
  it("are left alone by preview deployments", async () => {
    const { ensureSchedules } = await import("@/lib/qstash");
    Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
    expect(await ensureSchedules()).toBe("off");
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    expect(calls).toHaveLength(0);
  });
});

it("reports index savings only for partitions in use", () => {
  const part = (totalRows: number, brinBytes: number, btreeEstimateBytes: number): PartitionStat => ({ name: "p", start: null, projectRows: 0, totalRows, totalBytes: 0, brinBytes, btreeEstimateBytes });
  expect(indexSavings([part(0, 24, 0), part(10, 24, 120)])).toEqual({ brin: 24, btree: 120, saved: 96, percent: 80 });
  expect(indexSavings([part(1, 24, 8)])).toMatchObject({ saved: 0, percent: 0 });
});
it("writes durations with two units at most", () => {
  expect([10_000, 4 * 60_000, 80 * 60_000, 120 * 60_000, 76 * 3_600_000, 48 * 3_600_000].map(formatDuration)).toEqual(["Under 1 min", "4 min", "1 h 20 min", "2 h", "3 d 4 h", "2 d"]);
});
