import "server-only";
import { sql } from "drizzle-orm";
import { asServer } from "@/lib/db/client";
import { AppError, tooMany } from "@/lib/errors";
import { insertEvents } from "@/lib/events";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { redis } from "@/lib/redis";
import { admit, type Admission } from "./buffer";
import { BUCKET_CAPACITY, DAILY_EVENTS, FLUSH_AT_EVENTS, STORAGE_LIMIT_BYTES } from "./limits";
import type { EventRow } from "./schema";

export type Receipt = {
  accepted: number;
  /** "buffer": in Redis, on its way to PostgreSQL. "direct": already stored. */
  path: "buffer" | "direct";
  flush: "now" | "soon" | "none";
  remaining: number | null;
};

let storage: { bytes: number; checkedAt: number } | undefined;
/** Checked at most once a minute per server: it changes slowly, and every request would otherwise pay for it. */
async function refuseWhenFull() {
  if (!storage || Date.now() - storage.checkedAt > 60_000) {
    const [row] = await asServer((tx) => tx.execute<{ bytes: string }>(sql`select pulselake_private.storage_bytes() as bytes`));
    storage = { bytes: Number(row?.bytes ?? 0), checkedAt: Date.now() };
  }
  if (storage.bytes > STORAGE_LIMIT_BYTES) throw new AppError(507, "STORAGE_FULL", "This PulseLake has reached its storage limit. New events are refused until old ones expire.");
}

/** The one way in for events: the API, the importer and the traffic simulator all come through here. */
export async function acceptEvents(projectId: string, rows: readonly EventRow[]): Promise<Receipt> {
  await refuseWhenFull();
  const client = redis();
  if (client) {
    let admission: Admission | undefined;
    try {
      admission = await admit(client, projectId, rows);
    } catch (error) {
      // If Redis did take the batch and only its answer was lost, storing it below as well is harmless: same ids.
      log("error", "ingest.buffer_unavailable", { error });
    }
    if (admission && !admission.ok) {
      throw admission.reason === "DAILY"
        ? tooMany("DAILY_LIMIT", `This project has used its ${DAILY_EVENTS.toLocaleString("en-US")} events for today. The count restarts at 00:00 UTC.`, admission.retryAfterMs)
        : tooMany("RATE_LIMITED", `Too many events at once. A project can send ${BUCKET_CAPACITY.toLocaleString("en-US")} in a burst, then a steady 100 per second.`, admission.retryAfterMs);
    }
    if (admission) {
      const flush = admission.pending >= FLUSH_AT_EVENTS ? "now" : admission.scheduleFlush ? "soon" : "none";
      return { accepted: rows.length, path: "buffer", flush, remaining: admission.remaining };
    }
  }
  // Without the buffer there is still a limit, a coarser one kept in PostgreSQL.
  await rateLimit("ingest", projectId, 30, 60);
  await asServer((tx) => insertEvents(tx, [{ projectId, rows }]));
  return { accepted: rows.length, path: "direct", flush: "none", remaining: null };
}
