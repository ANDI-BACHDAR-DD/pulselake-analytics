import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { asServer } from "./db/client";
import { tooMany } from "./errors";

/** Vercel sets x-forwarded-for itself, so a client cannot spoof the first entry there. */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** Fixed window, counted in one atomic upsert. Keys are hashed so no IP address is stored. */
export async function rateLimit(scope: string, identity: string, limit: number, windowSeconds: number) {
  const key = createHash("sha256").update(`${scope}:${identity}`).digest("base64url");
  const rows = await asServer((tx) => tx.execute<{ ok: boolean }>(sql`select pulselake_private.hit_rate_limit(${key}, ${limit}, ${windowSeconds}) as ok`));
  if (!rows[0]?.ok) throw tooMany("RATE_LIMITED", "Too many requests. Wait a moment and try again.", windowSeconds * 1000);
}
