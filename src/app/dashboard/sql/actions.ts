"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { geminiModels } from "@/lib/ai/model";
import { MAX_QUESTION_LENGTH, questionToSql, type SqlAnswer } from "@/lib/ai/text-to-sql";
import { requireMember } from "@/lib/auth";
import { asUser } from "@/lib/db/client";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { requireProject } from "@/lib/projects";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { dryRun } from "@/lib/sql/run";
import { loadShape } from "@/lib/sql/schema-info";
import { deleteQuery, execute, saveQuery, type Outcome } from "@/lib/sql/studio";

/** Server actions are public endpoints. The project id is checked against its owner by everything these call. */
const uuid = z.uuid();
const HOUR = 3600;

const explain = (action: string, error: unknown): string => {
  if (error instanceof AppError) return error.message;
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Check what you entered.";
  log("error", "action.failed", { action, error });
  return "Something went wrong on our side. Try again in a moment.";
};

export async function runSql(projectId: string, sql: string): Promise<Outcome> {
  const { user } = await requireMember("/dashboard/sql");
  const input = z.object({ projectId: uuid, sql: z.string().max(20_000) }).safeParse({ projectId, sql });
  if (!input.success) return { ok: false, failure: { message: "This query is too long." } };
  return execute(user.id, input.data.projectId, input.data.sql, clientIp(await headers()));
}

const question = z.string("Write a question first.").trim().min(5, "Write a longer question.").max(MAX_QUESTION_LENGTH, `Use at most ${MAX_QUESTION_LENGTH} characters.`);
export type Answer = ({ ok: true } & SqlAnswer) | { ok: false; error: string };
/** Writes a query, and checks it the way it will be checked when it runs. Running it is a separate step. */
export async function askForSql(projectId: string, text: string): Promise<Answer> {
  const { user } = await requireMember("/dashboard/sql");
  try {
    const id = uuid.parse(projectId);
    const asked = question.parse(text);
    const models = geminiModels();
    await asUser(user.id, (tx) => requireProject(tx, id));
    // The demo account is shared, so the limit is per address. The second one keeps the whole deployment inside its AI quota.
    await rateLimit("ai:ip", clientIp(await headers()), 15, HOUR);
    await rateLimit("ai:app", "all", 200, 24 * HOUR);
    const shape = await loadShape(user.id, id);
    return { ok: true, ...await questionToSql({ models, question: asked, shape, check: (sql) => dryRun(user.id, id, sql) }) };
  } catch (error) {
    return { ok: false, error: explain("askForSql", error) };
  }
}

const newQuery = z.object({ title: z.string().trim().min(1, "Enter a name.").max(120, "Use at most 120 characters."), sql: z.string(), chartType: z.enum(["TABLE", "BAR", "LINE"]) });
export async function saveQueryAction(projectId: string, input: z.input<typeof newQuery>): Promise<{ error?: string }> {
  const { user } = await requireMember("/dashboard/sql");
  try {
    if (user.isDemo) throw new AppError(403, "DEMO", "The demo workspace is shared, so its saved queries are fixed. Create an account to keep your own.");
    await saveQuery(user.id, uuid.parse(projectId), newQuery.parse(input));
    revalidatePath("/dashboard", "layout");
    return {};
  } catch (error) {
    return { error: explain("saveQuery", error) };
  }
}

export async function deleteQueryAction(id: string): Promise<void> {
  const { user } = await requireMember("/dashboard/sql");
  if (user.isDemo) return;
  await deleteQuery(user.id, uuid.parse(id));
  revalidatePath("/dashboard", "layout");
}
