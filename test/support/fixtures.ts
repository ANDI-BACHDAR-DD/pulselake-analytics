import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { asServer } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { insertEvents } from "@/lib/events";
import type { EventRow } from "@/lib/ingest/schema";

/** Superuser connection, for what Supabase Auth or a person at the console would do. */
export const admin = postgres(process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/pulselake_test", { max: 4, onnotice: () => {} });

/** A new auth user, then what the app does on their first visit. */
export async function signUp(name = "Test User") {
  const id = randomUUID();
  const email = `${id}@example.com`;
  await admin`insert into auth.users (id, email) values (${id}, ${email})`;
  await asServer((tx) => tx.execute(sql`select pulselake_private.ensure_profile(${id}, ${email}, ${name})`));
  return { id, email };
}

export async function createProject(ownerId: string, retentionDays = 30) {
  const id = randomUUID();
  await asServer((tx) => tx.insert(projects).values({ id, ownerId, name: "Test project", slug: `test-${id}`, retentionDays }));
  return id;
}

/** One plain event at a given time. */
export const event = (occurredAt: Date, overrides: Partial<EventRow> = {}): EventRow => ({
  id: randomUUID(), event_name: "product_viewed", service: "catalog-service", endpoint: "GET /api/products/:id", status_code: 200, latency_ms: 40, user_identifier: "usr_test", metadata: {}, occurred_at: occurredAt.toISOString(), ...overrides,
});
export const store = (projectId: string, rows: EventRow[]) => asServer((tx) => insertEvents(tx, [{ projectId, rows }]));
export const countEvents = async (projectId: string) => (await admin<{ n: number }[]>`select count(*)::int as n from pulselake.event_logs where project_id = ${projectId}`)[0]!.n;

/** The PostgreSQL error code a promise fails with, whether or not Drizzle wrapped the original error. */
export async function failsWith(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code ?? "unknown";
  }
  return undefined;
}
