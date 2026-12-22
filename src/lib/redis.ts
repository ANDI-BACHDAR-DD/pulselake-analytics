import "server-only";
import { Redis } from "@upstash/redis";
import { env } from "./env";

let client: Redis | null | undefined;

/** Null when Upstash is not configured. Callers then use PostgreSQL directly. */
export function redis(): Redis | null {
  if (client !== undefined) return client;
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = env();
  // One quick retry: ingestion has a fallback, so failing fast beats keeping a client waiting.
  return (client = url && token ? new Redis({ url, token, automaticDeserialization: false, retry: { retries: 1, backoff: () => 100 } }) : null);
}
