import "server-only";
import type { Redis } from "@upstash/redis";
import { asServer, pgCode } from "@/lib/db/client";
import { insertEvents, type Batch } from "@/lib/events";
import { log } from "@/lib/log";
import { redis } from "@/lib/redis";
import { BUCKET_CAPACITY, DAILY_EVENTS, REFILL_PER_SECOND } from "./limits";
import type { EventRow } from "./schema";

const STREAM = "pulselake:events";
const PENDING = "pulselake:events:pending";
const SCHEDULED = "pulselake:events:flush-scheduled";
const DEAD = "pulselake:events:dead";
const bucketKey = (projectId: string) => `pulselake:bucket:${projectId}`;
const dailyKey = (projectId: string, day: string) => `pulselake:daily:${projectId}:${day}`;

/**
 * Takes tokens, counts the day's events and appends the batch, as one atomic step. Separate commands would let two
 * requests spend the same tokens, or spend tokens on a batch that never reached the buffer.
 * It also says whether this caller should schedule the flush: the first one since the last flush does.
 */
const ADMIT = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local capacity, rate, cost, daily = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = math.min(capacity, (tonumber(bucket[1]) or capacity) + math.max(0, now - (tonumber(bucket[2]) or now)) * rate / 1000)
if cost > tokens then return {0, 'RATE', math.ceil((cost - tokens) * 1000 / rate), math.floor(tokens)} end
if (tonumber(redis.call('GET', KEYS[2])) or 0) + cost > daily then return {0, 'DAILY', 0, math.floor(tokens)} end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens - cost), 'at', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity * 1000 / rate) + 1000)
redis.call('INCRBY', KEYS[2], cost)
redis.call('EXPIRE', KEYS[2], 172800)
redis.call('XADD', KEYS[3], '*', 'project', ARGV[5], 'count', cost, 'rows', ARGV[6])
local pending = redis.call('INCRBY', KEYS[4], cost)
local first = redis.call('SET', KEYS[5], '1', 'NX', 'PX', 30000)
return {1, first and 'FIRST' or 'JOINED', pending, math.floor(tokens - cost)}
`;

export type Admission =
  | { ok: true; scheduleFlush: boolean; pending: number; remaining: number }
  | { ok: false; reason: "RATE" | "DAILY"; retryAfterMs: number };

export async function admit(client: Redis, projectId: string, rows: readonly EventRow[], now = new Date()): Promise<Admission> {
  const day = now.toISOString().slice(0, 10);
  const [ok, detail, number, remaining] = (await client.eval(
    ADMIT,
    [bucketKey(projectId), dailyKey(projectId, day), STREAM, PENDING, SCHEDULED],
    [BUCKET_CAPACITY, REFILL_PER_SECOND, rows.length, DAILY_EVENTS, projectId, JSON.stringify(rows)],
  )) as [number | string, string, number | string, number | string];
  if (Number(ok) === 1) return { ok: true, scheduleFlush: detail === "FIRST", pending: Number(number), remaining: Number(remaining) };
  const midnight = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  return detail === "DAILY" ? { ok: false, reason: "DAILY", retryAfterMs: midnight - now.getTime() } : { ok: false, reason: "RATE", retryAfterMs: Number(number) };
}

/** Removes stored entries and lowers the counter only by what this caller really removed. */
const ACKNOWLEDGE = `
local removed = 0
for i = 1, #ARGV, 2 do
  if redis.call('XDEL', KEYS[1], ARGV[i]) == 1 then removed = removed + tonumber(ARGV[i + 1]) end
end
if redis.call('XLEN', KEYS[1]) == 0 then redis.call('SET', KEYS[2], 0) else redis.call('DECRBY', KEYS[2], removed) end
return removed
`;

type Entry = Batch & { entryId: string };
const acknowledge = (client: Redis, entries: readonly Entry[]) =>
  client.eval(ACKNOWLEDGE, [STREAM, PENDING], entries.flatMap((e) => [e.entryId, String(e.rows.length)]));

/** Through a script, because with automatic deserialization off the client's own xrange() returns another shape than its type says. */
async function read(client: Redis, count: number): Promise<Entry[]> {
  const entries = (await client.eval("return redis.call('XRANGE', KEYS[1], '-', '+', 'COUNT', ARGV[1])", [STREAM], [count])) as [string, string[]][];
  return entries.map(([entryId, flat]) => {
    const field = (name: string) => flat[flat.indexOf(name) + 1] ?? "";
    return { entryId, projectId: field("project"), rows: JSON.parse(field("rows")) as EventRow[] };
  });
}

/** Class 22 is a value PostgreSQL cannot represent, 23 one that breaks a rule. Retrying will never help those. */
const isDataError = (error: unknown) => /^2[23]/.test(pgCode(error) ?? "");

/** `projects` lists who received events, so only their alert rules need checking. */
export type Flushed = { stored: number; dead: number; projects: string[] };

/**
 * Moves everything that is buffered into PostgreSQL. An entry leaves Redis only after its transaction has committed, so
 * a crash between the two means it is stored again, and storing twice does nothing. For the same reason two flushes may
 * run at once without a lock.
 */
export async function flushBuffer({ budgetMs = 20_000 }: { budgetMs?: number } = {}): Promise<Flushed> {
  const client = redis();
  let stored = 0;
  let dead = 0;
  const projects = new Set<string>();
  if (!client) return { stored, dead, projects: [] };
  // Cleared before reading: a batch that arrives from here on schedules its own flush instead of counting on this one.
  await client.del(SCHEDULED);
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    const entries = await read(client, 10);
    if (entries.length === 0) break;
    try {
      stored += await asServer((tx) => insertEvents(tx, entries));
      await acknowledge(client, entries);
      for (const entry of entries) projects.add(entry.projectId);
    } catch (error) {
      if (!isDataError(error)) throw error;
      // One bad entry must not block the rest forever. Store them one by one and set the bad one aside.
      for (const entry of entries) {
        try {
          stored += await asServer((tx) => insertEvents(tx, [entry]));
          projects.add(entry.projectId);
        } catch (cause) {
          if (!isDataError(cause)) throw cause;
          log("error", "flush.entry_rejected", { entryId: entry.entryId, projectId: entry.projectId, rows: entry.rows.length, error: cause });
          await client.xadd(DEAD, "*", { project: entry.projectId, rows: JSON.stringify(entry.rows) }, { trim: { type: "MAXLEN", threshold: 100, comparison: "~" } });
          dead += entry.rows.length;
        }
        await acknowledge(client, [entry]);
      }
    }
  }
  return { stored, dead, projects: [...projects] };
}
