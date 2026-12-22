import { evaluateAlerts } from "@/lib/alerts/evaluate";
import { flushBuffer } from "@/lib/ingest/buffer";
import { FLUSH_PATH, worker } from "@/lib/qstash";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Called by QStash two seconds after the first event of a batch. Rules of the projects that received events are checked right away. */
export const POST = worker(FLUSH_PATH, async () => {
  const { stored, dead, projects } = await flushBuffer();
  return { stored, dead, ...(projects.length > 0 && await evaluateAlerts({ projectIds: projects })) };
});
