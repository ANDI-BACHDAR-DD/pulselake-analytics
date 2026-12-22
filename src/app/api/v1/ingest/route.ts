import { setTimeout as sleep } from "node:timers/promises";
import { after } from "next/server";
import { authenticateKey } from "@/lib/api-keys";
import { route, readJson } from "@/lib/http";
import { acceptEvents } from "@/lib/ingest/accept";
import { flushBuffer } from "@/lib/ingest/buffer";
import { BUCKET_CAPACITY } from "@/lib/ingest/limits";
import { batchSchema, MAX_BODY_BYTES } from "@/lib/ingest/schema";
import { log } from "@/lib/log";
import { FLUSH_DELAY_SECONDS, scheduleFlush } from "@/lib/qstash";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * F-04. Up to 1,000 events per request, answered with 202 as soon as they are safely in the buffer. Writing them to
 * PostgreSQL happens after the response: at once when many are waiting, otherwise two seconds later through QStash, so
 * a hundred small requests become one bulk insert.
 */
export const POST = route("ingest", async (request) => {
  const project = await authenticateKey(request.headers.get("authorization"));
  const rows = batchSchema(project.retentionDays).parse(await readJson(request, MAX_BODY_BYTES));
  const receipt = await acceptEvents(project.projectId, rows);

  if (receipt.flush !== "none") {
    after(async () => {
      try {
        if (receipt.flush === "soon") {
          if (await scheduleFlush()) return;
          await sleep(FLUSH_DELAY_SECONDS * 1000);
        }
        await flushBuffer();
      } catch (error) {
        // Nothing is lost: the events stay buffered and the next batch schedules another flush.
        log("error", "ingest.flush_failed", { error });
      }
    });
  }
  return Response.json(
    { ok: true, data: { accepted: receipt.accepted, stored: receipt.path === "direct" } },
    { status: 202, headers: { "Cache-Control": "no-store", ...(receipt.remaining !== null && { "RateLimit-Limit": String(BUCKET_CAPACITY), "RateLimit-Remaining": String(receipt.remaining) }) } },
  );
});
