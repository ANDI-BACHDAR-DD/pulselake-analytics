import { sql } from "drizzle-orm";
import { asServer } from "@/lib/db/client";
import { MAINTENANCE_PATH, worker } from "@/lib/qstash";
import { runRetention } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** F-03, once a day: partitions for the coming months, expired events, and old rate-limit counters. */
export const POST = worker(MAINTENANCE_PATH, async () => {
  const removed = await runRetention();
  const [row] = await asServer((tx) => tx.execute<{ n: number }>(sql`select pulselake_private.prune_rate_limits() as n`));
  return { ...removed, prunedCounters: row?.n ?? 0 };
});
