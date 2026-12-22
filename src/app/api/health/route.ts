import { sql } from "drizzle-orm";
import { asServer } from "@/lib/db/client";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** What a deploy check needs to know, and nothing more: which parts are configured and whether the database answers. */
export async function GET() {
  const config = (() => {
    try {
      const e = env();
      return { env: "ok" as const, demo: !!e.DEMO_PASSWORD, buffer: !!(e.UPSTASH_REDIS_REST_URL && e.UPSTASH_REDIS_REST_TOKEN), queue: !!(e.QSTASH_TOKEN && e.QSTASH_CURRENT_SIGNING_KEY && e.QSTASH_NEXT_SIGNING_KEY) };
    } catch {
      return { env: "missing" as const, demo: false, buffer: false, queue: false };
    }
  })();
  let database: "ok" | string = "skipped";
  if (config.env === "ok") {
    try {
      const rows = await asServer((tx) => tx.execute<{ role: string }>(sql`select current_user as role`));
      database = rows[0]?.role === "pulselake_app" ? "ok" : "wrong role";
    } catch (error) {
      log("error", "health.database_failed", { error });
      // The driver's message, which names the problem (wrong password, unknown tenant) but never the secret itself.
      database = error instanceof Error ? error.message.slice(0, 160) : "error";
    }
  }
  const healthy = config.env === "ok" && database === "ok";
  return Response.json({ ok: healthy, ...config, database }, { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
