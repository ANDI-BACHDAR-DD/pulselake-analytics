import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateKey, createKey, hashKey } from "@/lib/api-keys";
import { asServer } from "@/lib/db/client";
import { apiKeys, projects } from "@/lib/db/schema";
import { admit, flushBuffer } from "@/lib/ingest/buffer";
import { BUCKET_CAPACITY, DAILY_EVENTS } from "@/lib/ingest/limits";
import { batchSchema, MAX_METADATA_CHARS } from "@/lib/ingest/schema";
import { redis } from "@/lib/redis";
import { admin, countEvents, createProject, event, signUp, store } from "./support/fixtures";

// Outside a real request there is no "after the response", so the work is collected and run by the test.
const afterwards: (() => Promise<void>)[] = [];
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => afterwards.push(work) }));
const { POST } = await import("@/app/api/v1/ingest/route");
const { POST: flushWorker } = await import("@/app/api/workers/flush/route");

let owner: string;
let project: string;
let key: string;
const client = redis()!;
const now = () => new Date();

async function newKey(projectId: string) {
  const { key, ...stored } = createKey();
  await asServer((tx) => tx.insert(apiKeys).values({ projectId, name: "test", ...stored }));
  return key;
}
const send = (body: unknown, token: string | null = key, headers: Record<string, string> = {}) =>
  POST(new Request("https://pulselake.test/api/v1/ingest", { method: "POST", headers: { ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const plain = { event_name: "order_completed", service: "order-service" };
const batch = (n: number) => ({ events: Array.from({ length: n }, () => plain) });

beforeAll(async () => { owner = (await signUp()).id; });
beforeEach(async () => {
  await client.flushall();
  afterwards.length = 0;
  project = await createProject(owner);
  key = await newKey(project);
});
afterAll(() => admin.end());

describe("API keys", () => {
  it("stores only a hash, and enough of the key to recognise it", async () => {
    const [row] = await admin`select * from pulselake.api_keys where project_id = ${project}`;
    expect(row).toMatchObject({ key_hash: hashKey(key), key_prefix: key.slice(0, 14) });
    expect(JSON.stringify(row)).not.toContain(key);
  });
  it("accepts a live key and notes when it was used", async () => {
    expect(await authenticateKey(`Bearer ${key}`)).toEqual({ projectId: project, retentionDays: 30 });
    expect((await admin`select last_used_at from pulselake.api_keys where project_id = ${project}`)[0]!.last_used_at).toBeInstanceOf(Date);
  });
  it("refuses a missing, malformed, unknown or revoked key the same way", async () => {
    const answers = [await send(batch(1), null), await send(batch(1), "nope"), await send(batch(1), createKey().key)];
    await asServer((tx) => tx.update(apiKeys).set({ revokedAt: now() }).where(eq(apiKeys.projectId, project)));
    answers.push(await send(batch(1)));
    const bodies = await Promise.all(answers.map((r) => r.text()));
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401]);
    expect(new Set(bodies).size).toBe(1);
  });
});

describe("POST /api/v1/ingest", () => {
  it("answers 202 from the buffer and stores the events afterwards, once", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    const response = await send({ events: [{ ...plain, endpoint: "POST /api/orders", status_code: 201, latency_ms: 95.4, user_id: "u1", metadata: { region: "eu", nested: { ok: true } }, occurred_at: at }, plain] });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true, data: { accepted: 2, stored: false } });
    expect(response.headers.get("ratelimit-remaining")).toBe(String(BUCKET_CAPACITY - 2));
    expect(await countEvents(project)).toBe(0);

    expect(afterwards).toHaveLength(1);
    await flushBuffer();
    await flushBuffer();
    const rows = await admin`select * from pulselake.event_logs where project_id = ${project} order by occurred_at`;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ event_name: "order_completed", status_code: 201, latency_ms: 95, user_identifier: "u1", metadata: { region: "eu", nested: { ok: true } }, occurred_at: new Date(at) });
    expect(rows[1]).toMatchObject({ endpoint: null, status_code: 200, latency_ms: 0, metadata: {} });
  });

  it("accepts a bare array, and 1,000 events but not 1,001", async () => {
    expect((await send([plain])).status).toBe(202);
    expect((await send(batch(1_000))).status).toBe(202);
    const refused = await send(batch(1_001));
    expect(refused.status).toBe(422);
    expect((await refused.json()).error.fields).toEqual({ events: "At most 1000 events per request." });
  });

  it("stores nothing when one event is wrong, and says which field of which event", async () => {
    const response = await send({ events: [plain, { ...plain, status_code: 700 }, { service: "x", event_name: "" }, { ...plain, latency: 5 }, { ...plain, occurred_at: "yesterday" }] });
    expect(response.status).toBe(422);
    const { fields } = (await response.json()).error;
    expect(Object.keys(fields)).toEqual(["events.1.status_code", "events.2.event_name", "events.3", "events.4.occurred_at"]);
    expect(await client.xlen("pulselake:events")).toBe(0);
  });

  it("refuses broken JSON and oversized bodies, even with a false Content-Length", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send(null)).status).toBe(422);
    const big = JSON.stringify({ events: [{ ...plain, endpoint: "x".repeat(1_100_000) }] });
    expect((await send(big, key, { "content-length": "10" })).status).toBe(413);
  });

  it("schedules one flush for many small requests, and flushes at once when 500 events wait", async () => {
    for (let i = 0; i < 5; i += 1) await send(batch(10));
    expect(afterwards).toHaveLength(1);
    await send(batch(450));
    expect(afterwards).toHaveLength(2);
    await afterwards[1]!();
    expect(await countEvents(project)).toBe(500);
    // The flush cleared the flag, so the next batch schedules its own.
    await send(batch(1));
    expect(afterwards).toHaveLength(3);
  });

  it("goes straight to PostgreSQL when Redis does not answer", async () => {
    const broken = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await send(batch(3));
    broken.mockRestore();
    quiet.mockRestore();
    expect(await response.json()).toEqual({ ok: true, data: { accepted: 3, stored: true } });
    expect(await countEvents(project)).toBe(3);
  });
});

describe("what may be stored", () => {
  const check = (extra: object, retention = 30) => batchSchema(retention).safeParse([{ ...plain, ...extra }]);
  it("holds events to the project's retention and to the present", () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    expect(check({ occurred_at: daysAgo(6.9) }, 7).success).toBe(true);
    expect(check({ occurred_at: daysAgo(7.1) }, 7).success).toBe(false);
    expect(check({ occurred_at: daysAgo(-1) }).success).toBe(false);
    expect(check({ occurred_at: "2026-12-22T09:00:00" }).success).toBe(false);
  });
  it("refuses text PostgreSQL cannot hold, wherever it hides", () => {
    for (const bad of ["a\0b", "\ud800"]) {
      expect(check({ endpoint: bad }).success).toBe(false);
      expect(check({ metadata: { deep: [{ value: bad }] } }).success).toBe(false);
      expect(check({ metadata: { [bad]: 1 } }).success).toBe(false);
    }
    // The six characters \u0000 written out are ordinary text.
    expect(check({ metadata: { path: "C:\\u0000", emoji: "🌊" } }).success).toBe(true);
  });
  it("always fits the database's own limits when it passes here", async () => {
    // The densest JSON there is: a two-character number becomes twelve bytes of jsonb.
    const numbers = Array.from({ length: Math.floor((MAX_METADATA_CHARS - 8) / 2) }, () => 1);
    const parsed = check({ event_name: "n".repeat(100), service: "s".repeat(100), endpoint: "é".repeat(300), user_id: "u".repeat(200), metadata: { a: numbers }, latency_ms: 86_400_000 });
    expect(parsed.success).toBe(true);
    expect(await store(project, parsed.data!)).toBe(1);
    const [row] = await admin`select metadata from pulselake.event_logs where project_id = ${project}`;
    expect(row!.metadata).toEqual({ a: numbers });
  });
});

describe("token bucket", () => {
  const rows = (n: number) => Array.from({ length: n }, () => event(now()));
  it("allows a burst, then says how long to wait", async () => {
    for (let i = 0; i < 5; i += 1) expect(await admit(client, project, rows(1_000))).toMatchObject({ ok: true });
    const refused = await admit(client, project, rows(1_000));
    // 1,000 tokens at 100 a second, less what came back during the test.
    expect(refused).toMatchObject({ ok: false, reason: "RATE" });
    expect((refused as { retryAfterMs: number }).retryAfterMs).toBeGreaterThan(8_000);
    expect((refused as { retryAfterMs: number }).retryAfterMs).toBeLessThanOrEqual(10_000);
    // A refused batch costs nothing and is not buffered, and other projects are not affected.
    expect(await client.xlen("pulselake:events")).toBe(5);
    expect(await admit(client, await createProject(owner), rows(1_000))).toMatchObject({ ok: true });
  });

  it("refills with time", async () => {
    for (let i = 0; i < 5; i += 1) await admit(client, project, rows(1_000));
    await new Promise((done) => setTimeout(done, 300));
    expect(await admit(client, project, rows(20))).toMatchObject({ ok: true });
  });

  it("never lets simultaneous requests spend the same tokens", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => admit(client, project, rows(500))));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
  });

  it("answers 429 with Retry-After over HTTP", async () => {
    for (let i = 0; i < 5; i += 1) await send(batch(1_000));
    const response = await send(batch(1_000));
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThanOrEqual(8);
    expect((await response.json()).error.code).toBe("RATE_LIMITED");
  });

  it("stops at the daily limit until midnight UTC", async () => {
    const at = new Date("2026-12-22T23:00:00Z");
    await client.set(`pulselake:daily:${project}:2026-12-22`, DAILY_EVENTS - 1);
    expect(await admit(client, project, rows(2), at)).toEqual({ ok: false, reason: "DAILY", retryAfterMs: 3_600_000 });
    expect(await admit(client, project, rows(1), at)).toMatchObject({ ok: true });
    expect(await admit(client, project, rows(1), new Date("2026-12-23T00:00:01Z"))).toMatchObject({ ok: true });
  });
});

describe("flushing the buffer", () => {
  it("stores each event once when two workers run together", async () => {
    for (let i = 0; i < 25; i += 1) await admit(client, project, Array.from({ length: 40 }, () => event(new Date(Date.now() - Math.random() * 1e6))));
    const [a, b] = await Promise.all([flushBuffer(), flushBuffer()]);
    expect(a.stored + b.stored).toBe(1_000);
    expect(await countEvents(project)).toBe(1_000);
    expect([await client.xlen("pulselake:events"), Number(await client.get("pulselake:events:pending"))]).toEqual([0, 0]);
  });

  it("stores nothing twice when a worker died after committing", async () => {
    const rows = [event(now()), event(now())];
    await admit(client, project, rows);
    await store(project, rows);
    expect(await flushBuffer()).toMatchObject({ stored: 0, dead: 0 });
    expect(await countEvents(project)).toBe(2);
  });

  it("sets one impossible batch aside and stores the rest", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await admit(client, project, [event(now())]);
    await admit(client, project, [event(now(), { status_code: 9 })]);
    await admit(client, project, [event(now())]);
    expect(await flushBuffer()).toMatchObject({ stored: 2, dead: 1 });
    quiet.mockRestore();
    expect([await client.xlen("pulselake:events"), await client.xlen("pulselake:events:dead")]).toEqual([0, 1]);
  });

  it("drops events of a project deleted while they waited", async () => {
    await admit(client, project, [event(now())]);
    await asServer((tx) => tx.delete(projects).where(eq(projects.id, project)));
    expect(await flushBuffer()).toMatchObject({ stored: 0, dead: 0 });
    expect(await countEvents(project)).toBe(0);
  });
});

describe("flush worker", () => {
  const call = (signature?: string) => flushWorker(new Request("https://pulselake.test/api/workers/flush", { method: "POST", body: "{}", headers: signature ? { "upstash-signature": signature } : {} }));
  /** What QStash sends: an HS256 token over the URL and the body's hash. */
  const sign = async (secret: string, url = "https://pulselake.test/api/workers/flush") => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const body = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("{}"))).toString("base64url");
    const seconds = Math.floor(Date.now() / 1000);
    const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part({ iss: "Upstash", sub: url, exp: seconds + 300, nbf: seconds - 5, iat: seconds, jti: "x", body })}`;
    return `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
  };
  it("runs only for a signature made with our key, for this address", async () => {
    await admit(client, project, [event(now())]);
    expect((await call()).status).toBe(401);
    expect((await call(await sign("someone-else"))).status).toBe(401);
    expect((await call(await sign("sig_current", "https://pulselake.test/other"))).status).toBe(401);
    expect(await countEvents(project)).toBe(0);
    const quiet = vi.spyOn(console, "info").mockImplementation(() => {});
    const response = await call(await sign("sig_current"));
    quiet.mockRestore();
    expect(await response.json()).toMatchObject({ ok: true, stored: 1, dead: 0, opened: 0 });
  });
});
