import { evaluateAlerts } from "@/lib/alerts/evaluate";
import { flushBuffer } from "@/lib/ingest/buffer";
import { ALERTS_PATH, worker } from "@/lib/qstash";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** F-11, every ten minutes. Anything still buffered is stored first, so rules see it. */
export const POST = worker(ALERTS_PATH, async () => {
  const { stored } = await flushBuffer({ budgetMs: 10_000 });
  return { stored, ...await evaluateAlerts("all") };
});
