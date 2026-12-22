import "server-only";
import { Client, Receiver } from "@upstash/qstash";
import { appUrl, env } from "./env";
import { log } from "./log";

export const FLUSH_PATH = "/api/workers/flush";
export const FLUSH_DELAY_SECONDS = 2;

/** Asks QStash to call the flush worker shortly. Returns false when it is not configured or refuses. */
export async function scheduleFlush(): Promise<boolean> {
  const { QSTASH_TOKEN: token, QSTASH_URL: baseUrl } = env();
  if (!token) return false;
  try {
    await new Client({ token, ...(baseUrl && { baseUrl }) }).publishJSON({ url: appUrl(FLUSH_PATH), body: {}, delay: FLUSH_DELAY_SECONDS, retries: 3 });
    return true;
  } catch (error) {
    log("error", "qstash.schedule_failed", { error });
    return false;
  }
}

/** Only QStash, signing with our keys, may call a worker. */
export async function verifyQStash(signature: string | null, body: string, path: string): Promise<boolean> {
  const { QSTASH_CURRENT_SIGNING_KEY: currentSigningKey, QSTASH_NEXT_SIGNING_KEY: nextSigningKey } = env();
  if (!signature || !currentSigningKey || !nextSigningKey) return false;
  try {
    return await new Receiver({ currentSigningKey, nextSigningKey }).verify({ signature, body, url: appUrl(path) });
  } catch {
    return false;
  }
}
