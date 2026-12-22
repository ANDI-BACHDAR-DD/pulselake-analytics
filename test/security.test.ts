import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServer, asUser } from "@/lib/db/client";
import { alertIncidents, alertRules, apiKeys, eventLogs, profiles, projects, savedQueries } from "@/lib/db/schema";
import { insertEvents } from "@/lib/events";
import { safeNext } from "@/lib/safe-next";
import { admin, createProject, event, failsWith, signUp } from "./support/fixtures";

let ana: string;
let ben: string;
let anasProject: string;
const DENIED = "42501";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

beforeAll(async () => {
  ana = (await signUp("Ana")).id;
  ben = (await signUp("Ben")).id;
  anasProject = await createProject(ana);
  await asServer(async (tx) => {
    await insertEvents(tx, [{ projectId: anasProject, rows: [event(new Date()), event(new Date())] }]);
    await tx.insert(savedQueries).values({ projectId: anasProject, title: "q", sqlQuery: "select 1" });
    await tx.insert(apiKeys).values({ projectId: anasProject, name: "ci", keyPrefix: "pl_live_abcd", keyHash: hash("ana") });
    const [rule] = await tx.insert(alertRules).values({ projectId: anasProject, name: "errors", metric: "ERROR_RATE_PERCENT", threshold: 5 }).returning();
    await tx.insert(alertIncidents).values({ projectId: anasProject, ruleId: rule!.id, observedValue: 9.5 });
  });
});
afterAll(() => admin.end());

const keyColumns = { id: apiKeys.id, prefix: apiKeys.keyPrefix };
const visible = (user: string) =>
  asUser(user, async (tx) => ({
    projects: (await tx.select().from(projects)).length,
    events: (await tx.select().from(eventLogs)).length,
    queries: (await tx.select().from(savedQueries)).length,
    keys: (await tx.select(keyColumns).from(apiKeys)).length,
    rules: (await tx.select().from(alertRules)).length,
    incidents: (await tx.select().from(alertIncidents)).length,
    profiles: (await tx.select().from(profiles)).length,
  }));

describe("tenant isolation", () => {
  it("shows a person their own rows even when the query forgets to filter", async () => {
    expect(await visible(ana)).toEqual({ projects: 1, events: 2, queries: 1, keys: 1, rules: 1, incidents: 1, profiles: 1 });
    expect(await visible(ben)).toEqual({ projects: 0, events: 0, queries: 0, keys: 0, rules: 0, incidents: 0, profiles: 1 });
  });

  it("shows nothing when no user is set", async () => {
    const rows = await asServer(async (tx) => {
      await tx.execute(sql`set local role pulselake_member`);
      return tx.select().from(eventLogs);
    });
    expect(rows).toEqual([]);
  });

  it("stops one person writing into another's project", async () => {
    expect(await failsWith(asUser(ben, (tx) => tx.insert(savedQueries).values({ projectId: anasProject, title: "x", sqlQuery: "select 1" })))).toBe(DENIED);
    expect(await failsWith(asUser(ben, (tx) => tx.insert(apiKeys).values({ projectId: anasProject, name: "x", keyPrefix: "pl_live_evil", keyHash: hash("ben") })))).toBe(DENIED);
    expect(await failsWith(asUser(ben, (tx) => tx.insert(projects).values({ ownerId: ana, name: "x", slug: "x-for-ana" })))).toBe(DENIED);
    expect(await asUser(ben, (tx) => tx.delete(projects).where(eq(projects.id, anasProject)).returning())).toEqual([]);
  });

  it("lets a person create a project and change its retention, but only to an offered value", async () => {
    const [mine] = await asUser(ben, (tx) => tx.insert(projects).values({ ownerId: ben, name: "Ben's API", slug: "bens-api" }).returning());
    await asUser(ben, (tx) => tx.update(projects).set({ retentionDays: 7 }).where(eq(projects.id, mine!.id)));
    expect(await failsWith(asUser(ben, (tx) => tx.update(projects).set({ retentionDays: 365 }).where(eq(projects.id, mine!.id))))).toBe("23514");
    expect(await failsWith(asUser(ben, (tx) => tx.update(projects).set({ ownerId: ana }).where(eq(projects.id, mine!.id))))).toBe(DENIED);
  });
});

describe("what a signed-in person may not do", () => {
  it("cannot read a key's hash", async () => {
    expect(await failsWith(asUser(ana, (tx) => tx.select().from(apiKeys)))).toBe(DENIED);
  });
  it("cannot write, change or delete events, or change incidents", async () => {
    expect(await failsWith(asUser(ana, (tx) => insertEvents(tx, [{ projectId: anasProject, rows: [event(new Date())] }])))).toBe(DENIED);
    expect(await failsWith(asUser(ana, (tx) => tx.delete(eventLogs)))).toBe(DENIED);
    expect(await failsWith(asUser(ana, (tx) => tx.update(alertIncidents).set({ observedValue: 0 })))).toBe(DENIED);
  });
  it("cannot reach a partition directly, which would skip the parent's policies", async () => {
    expect(await failsWith(asUser(ana, (tx) => tx.execute(sql`select * from pulselake_partitions.event_logs_default`)))).toBe(DENIED);
  });
  it("cannot run retention or manage partitions", async () => {
    expect(await failsWith(asUser(ana, (tx) => tx.execute(sql`select * from pulselake_private.run_retention(false)`)))).toBe(DENIED);
    expect(await failsWith(asUser(ana, (tx) => tx.execute(sql`select pulselake_private.ensure_partitions(2)`)))).toBe(DENIED);
  });
});

describe("the server's own role", () => {
  it("cannot edit stored events, alter tables or read other schemas' users", async () => {
    expect(await failsWith(asServer((tx) => tx.update(eventLogs).set({ latencyMs: 1 })))).toBe(DENIED);
    expect(await failsWith(asServer((tx) => tx.execute(sql`drop table pulselake_partitions.event_logs_default`)))).toBe(DENIED);
    expect(await failsWith(asServer((tx) => tx.execute(sql`select * from auth.users`)))).toBe(DENIED);
  });
});

describe("Supabase's browser roles", () => {
  it.each(["anon", "authenticated"])("%s cannot read anything", async (role) => {
    expect(await failsWith(admin.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); await tx`select * from pulselake.event_logs`; }))).toBe(DENIED);
  });
});

describe("data rules", () => {
  it("keeps an incident in its rule's project, and one open incident per rule", async () => {
    const [rule] = await asServer((tx) => tx.select().from(alertRules).where(eq(alertRules.projectId, anasProject)));
    const other = await createProject(ben);
    expect(await failsWith(asServer((tx) => tx.insert(alertIncidents).values({ projectId: other, ruleId: rule!.id, observedValue: 1, status: "RESOLVED", resolvedAt: new Date() })))).toBe("23503");
    expect(await failsWith(asServer((tx) => tx.insert(alertIncidents).values({ projectId: anasProject, ruleId: rule!.id, observedValue: 1 })))).toBe("23505");
  });
  it("only redirects inside the app after login", () => {
    expect(safeNext("/dashboard/sql")).toBe("/dashboard/sql");
    for (const bad of ["https://evil.example", "//evil.example", "/dashboard/../x", undefined]) expect(safeNext(bad)).toBe("/dashboard");
  });
});
