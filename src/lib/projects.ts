import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { createKey } from "./api-keys";
import { asUser, type Tx } from "./db/client";
import { apiKeys, projects } from "./db/schema";
import { AppError } from "./errors";

export const PROJECT_COOKIE = "pulselake-project";
const MAX_PROJECTS = 5;
const MAX_LIVE_KEYS = 10;

export type Project = typeof projects.$inferSelect;

/** The signed-in person's projects, and the one they are looking at: the remembered one if it is still theirs, else the first. */
export const currentProject = cache(async (userId: string): Promise<{ all: Project[]; current: Project | undefined }> => {
  const all = await asUser(userId, (tx) => tx.select().from(projects).orderBy(asc(projects.createdAt)));
  const remembered = (await cookies()).get(PROJECT_COOKIE)?.value;
  return { all, current: all.find((p) => p.id === remembered) ?? all[0] };
});

/** Row-level security already hides other people's projects. This turns "no row" into an answer. */
export async function requireProject(tx: Tx, projectId: string): Promise<Project> {
  const [project] = await tx.select().from(projects).where(eq(projects.id, projectId));
  if (!project) throw new AppError(404, "NOT_FOUND", "This project no longer exists. Reload the page.");
  return project;
}

const slugify = (name: string) => {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return `${base || "project"}-${randomBytes(3).toString("hex")}`;
};

export const createProject = (userId: string, input: { name: string; retentionDays: number }) =>
  asUser(userId, async (tx) => {
    const [existing] = await tx.select({ n: count() }).from(projects);
    if ((existing?.n ?? 0) >= MAX_PROJECTS) throw new AppError(409, "LIMIT", `An account can have ${MAX_PROJECTS} projects.`);
    const [project] = await tx.insert(projects).values({ ...input, ownerId: userId, slug: slugify(input.name) }).returning();
    return project!;
  });

/** Every column except the hash, which this role may not read. */
const keyColumns = { id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.keyPrefix, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt, createdAt: apiKeys.createdAt };
export const listKeys = (userId: string, projectId: string) =>
  asUser(userId, (tx) => tx.select(keyColumns).from(apiKeys).where(eq(apiKeys.projectId, projectId)).orderBy(desc(apiKeys.createdAt)));

/** Returns the full key. This is the only moment it exists outside the caller's hands. */
export const addKey = (userId: string, projectId: string, name: string) =>
  asUser(userId, async (tx) => {
    await requireProject(tx, projectId);
    const [live] = await tx.select({ n: count() }).from(apiKeys).where(and(eq(apiKeys.projectId, projectId), isNull(apiKeys.revokedAt)));
    if ((live?.n ?? 0) >= MAX_LIVE_KEYS) throw new AppError(409, "LIMIT", `A project can have ${MAX_LIVE_KEYS} live keys. Revoke one you no longer use.`);
    const { key, ...stored } = createKey();
    await tx.insert(apiKeys).values({ projectId, name, ...stored });
    return key;
  });

export const revokeKey = (userId: string, keyId: string) =>
  asUser(userId, (tx) => tx.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.id, keyId), isNull(apiKeys.revokedAt))));
