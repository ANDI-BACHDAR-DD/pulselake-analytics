"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { asUser } from "@/lib/db/client";
import { AppError } from "@/lib/errors";
import { toRow } from "@/lib/events";
import { fieldErrors, type FormState } from "@/lib/form";
import { acceptEvents } from "@/lib/ingest/accept";
import { flushBuffer } from "@/lib/ingest/buffer";
import { batchSchema } from "@/lib/ingest/schema";
import { log } from "@/lib/log";
import { addKey, createProject, PROJECT_COOKIE, requireProject, revokeKey } from "@/lib/projects";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { generateSpike } from "@/lib/telemetry/generate";

/** Server actions are public endpoints: each one checks the session, then works through row-level security. */
const uuid = z.uuid();
const explain = (action: string, error: unknown): string => {
  if (error instanceof AppError) return error.message;
  log("error", "action.failed", { action, error });
  return "Something went wrong on our side. Try again in a moment.";
};
const remember = async (projectId: string) =>
  (await cookies()).set(PROJECT_COOKIE, projectId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/dashboard", maxAge: 60 * 60 * 24 * 365 });

export async function selectProject(form: FormData): Promise<void> {
  await requireMember();
  const id = uuid.safeParse(form.get("project"));
  // The id is only a preference: a page shows it if it is one of this person's projects, and ignores it otherwise.
  if (id.success) await remember(id.data);
  revalidatePath("/dashboard", "layout");
}

const newProject = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(80, "Use at most 80 characters."),
  retentionDays: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)], "Choose 7, 30 or 90 days.")),
});
export async function createProjectAction(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireMember();
  const parsed = newProject.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await remember((await createProject(user.id, parsed.data)).id);
  } catch (error) {
    return { error: explain("createProject", error) };
  }
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/projects");
}

const newKey = z.object({ projectId: z.uuid(), name: z.string().trim().min(1, "Enter a name.").max(60, "Use at most 60 characters.") });
export type KeyState = FormState & { key?: string };
export async function createKeyAction(_: KeyState, form: FormData): Promise<KeyState> {
  const { user } = await requireMember();
  const parsed = newKey.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    const key = await addKey(user.id, parsed.data.projectId, parsed.data.name);
    revalidatePath("/dashboard/projects");
    return { key };
  } catch (error) {
    return { error: explain("createKey", error) };
  }
}

export async function revokeKeyAction(keyId: string): Promise<void> {
  const { user } = await requireMember();
  await revokeKey(user.id, uuid.parse(keyId));
  revalidatePath("/dashboard/projects");
}

export type SpikeState = { error?: string; result?: { stored: number; ms: number; p99: number; errorRate: number } };
/** F-06. The same path as real traffic: validation limits, token bucket, Redis buffer, bulk insert. */
export async function simulateSpike(_: SpikeState, form: FormData): Promise<SpikeState> {
  const { user } = await requireMember();
  const projectId = uuid.safeParse(form.get("projectId"));
  if (!projectId.success) return { error: "Reload the page and try again." };
  try {
    await asUser(user.id, (tx) => requireProject(tx, projectId.data));
    await rateLimit("spike", clientIp(await headers()), 10, 600);
    const startedAt = performance.now();
    const receipt = await acceptEvents(projectId.data, generateSpike({ now: new Date() }).map(toRow));
    // Someone is watching the chart, so this does not wait for the timer.
    if (receipt.path === "buffer") await flushBuffer();
    const ms = Math.round(performance.now() - startedAt);
    const [recent] = await asUser(user.id, (tx) => tx.execute<{ p99: number; error_rate: number }>(sql`
      select percentile_cont(0.99) within group (order by latency_ms) as p99,
             (100.0 * count(*) filter (where status_code >= 500) / count(*))::float as error_rate
      from pulselake.event_logs where project_id = ${projectId.data} and occurred_at >= now() - interval '5 minutes'`));
    revalidatePath("/dashboard");
    return { result: { stored: receipt.accepted, ms, p99: recent?.p99 ?? 0, errorRate: recent?.error_rate ?? 0 } };
  } catch (error) {
    return { error: explain("simulateSpike", error) };
  }
}

export type ImportResult = { ok: true; stored: number } | { ok: false; error: string };
/** F-05. The browser sends the file in batches of at most 1,000 rows, already mapped. Nothing it says is trusted. */
export async function importEvents(projectId: string, events: unknown): Promise<ImportResult> {
  const { user } = await requireMember();
  try {
    const project = await asUser(user.id, (tx) => requireProject(tx, uuid.parse(projectId)));
    const parsed = batchSchema(project.retentionDays).safeParse(events);
    if (!parsed.success) return { ok: false, error: "Some rows are not valid. Reload the page and choose the file again." };
    const receipt = await acceptEvents(project.id, parsed.data);
    if (receipt.path === "buffer") await flushBuffer();
    revalidatePath("/dashboard");
    return { ok: true, stored: receipt.accepted };
  } catch (error) {
    return { ok: false, error: explain("importEvents", error) };
  }
}
