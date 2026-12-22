import { flushBuffer } from "@/lib/ingest/buffer";
import { log } from "@/lib/log";
import { FLUSH_PATH, verifyQStash } from "@/lib/qstash";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Called by QStash two seconds after the first event of a batch. A failure answers 500, so QStash tries again. */
export async function POST(request: Request) {
  const body = await request.text();
  if (!(await verifyQStash(request.headers.get("upstash-signature"), body, FLUSH_PATH))) return Response.json({ ok: false }, { status: 401 });
  try {
    const result = await flushBuffer();
    log("info", "flush.done", result);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    log("error", "flush.failed", { error });
    return Response.json({ ok: false }, { status: 500 });
  }
}
