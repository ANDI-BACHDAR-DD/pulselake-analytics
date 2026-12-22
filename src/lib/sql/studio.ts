import "server-only";
import { asc, count, eq } from "drizzle-orm";
import { asUser } from "@/lib/db/client";
import { savedQueries } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { requireProject } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import { checkSql } from "./guard";
import { runQuery } from "./run";
import type { ChartType, QueryFailure, QueryResult } from "./types";

const MAX_SAVED = 50;
export type Outcome = { ok: true; result: QueryResult } | { ok: false; failure: QueryFailure };
export type SavedQuery = { id: string; title: string; sql: string; chartType: ChartType };

/** Runs a query for a person at the keyboard: limited per address, and with every failure turned into something to read. */
export async function execute(userId: string, projectId: string, sql: string, ip: string): Promise<Outcome> {
  try {
    await rateLimit("sql", ip, 60, 60);
    return { ok: true, result: await runQuery(userId, projectId, sql) };
  } catch (error) {
    if (!(error instanceof AppError)) {
      log("error", "sql.failed", { error });
      return { ok: false, failure: { message: "Something went wrong on our side. Try again in a moment." } };
    }
    const { hint, position } = error as AppError & { hint?: string; position?: number };
    return { ok: false, failure: { message: error.message, ...(hint && { hint }), ...(position && { line: lineAt(sql, position) }) } };
  }
}

/** The text that ran has no leading blank lines, but the one on screen may. */
export function lineAt(input: string, position: number): number {
  const lead = input.length - input.trimStart().length;
  return input.slice(0, lead + position - 1).split("\n").length;
}

export const listQueries = (userId: string, projectId: string): Promise<SavedQuery[]> =>
  asUser(userId, (tx) =>
    tx.select({ id: savedQueries.id, title: savedQueries.title, sql: savedQueries.sqlQuery, chartType: savedQueries.chartType })
      .from(savedQueries).where(eq(savedQueries.projectId, projectId)).orderBy(asc(savedQueries.createdAt)));

export const saveQuery = (userId: string, projectId: string, input: { title: string; sql: string; chartType: ChartType }): Promise<string> => {
  const sqlQuery = checkSql(input.sql);
  return asUser(userId, async (tx) => {
    await requireProject(tx, projectId);
    const [saved] = await tx.select({ n: count() }).from(savedQueries).where(eq(savedQueries.projectId, projectId));
    if ((saved?.n ?? 0) >= MAX_SAVED) throw new AppError(409, "LIMIT", `A project can have ${MAX_SAVED} saved queries. Delete one you no longer use.`);
    const [row] = await tx.insert(savedQueries).values({ projectId, title: input.title, sqlQuery, chartType: input.chartType }).returning({ id: savedQueries.id });
    return row!.id;
  });
};

export const deleteQuery = (userId: string, id: string) => asUser(userId, (tx) => tx.delete(savedQueries).where(eq(savedQueries.id, id)));
