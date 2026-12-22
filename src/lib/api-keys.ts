import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { asServer } from "./db/client";
import { apiKeys, projects } from "./db/schema";
import { AppError } from "./errors";

const KEY = /^pl_live_[A-Za-z0-9_-]{32}$/;

/** 192 random bits. A plain SHA-256 is enough for that; slow hashes exist for passwords people can guess. */
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export function createKey() {
  const key = `pl_live_${randomBytes(24).toString("base64url")}`;
  return { key, keyHash: hashKey(key), keyPrefix: key.slice(0, "pl_live_".length + 6) };
}

/** The project a request's API key belongs to. One message for every failure, so it does not reveal which keys exist. */
export async function authenticateKey(authorization: string | null): Promise<{ projectId: string; retentionDays: number }> {
  const refused = () => new AppError(401, "INVALID_API_KEY", "Send a valid API key as: Authorization: Bearer pl_live_...", { headers: { "WWW-Authenticate": "Bearer" } });
  const key = /^Bearer +(\S+)$/i.exec(authorization ?? "")?.[1];
  if (!key || !KEY.test(key)) throw refused();
  return asServer(async (tx) => {
    const [found] = await tx.select({ id: apiKeys.id, projectId: projects.id, retentionDays: projects.retentionDays })
      .from(apiKeys).innerJoin(projects, eq(projects.id, apiKeys.projectId))
      .where(and(eq(apiKeys.keyHash, hashKey(key)), isNull(apiKeys.revokedAt)));
    if (!found) throw refused();
    // At most one write a minute per key, however busy it is.
    await tx.update(apiKeys).set({ lastUsedAt: sql`now()` })
      .where(and(eq(apiKeys.id, found.id), or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, sql`now() - interval '1 minute'`))));
    return { projectId: found.projectId, retentionDays: found.retentionDays };
  });
}
