import type { TransactionSql } from "postgres";
import { db } from "@/lib/db/client";
import { AppError } from "@/lib/errors";
import { checkSql, SqlRefused, SqlUnreadable } from "./guard";
import type { Cell, Column, ColumnKind, QueryResult } from "./types";

export const MAX_ROWS = 1000;
export const TIMEOUT_MS = 5000;
const MAX_BYTES = 1_000_000;
/** PostgreSQL's own cost estimate. Reading and sorting every event the storage limit allows costs well under a million. */
const MAX_COST = 5_000_000;

/** Why PostgreSQL did not run the query, in words for the person who wrote it. */
export class SqlFailed extends AppError {
  constructor(code: string, message: string, readonly hint?: string, readonly position?: number) {
    super(422, code, message);
  }
}

const KINDS: Record<number, ColumnKind> = {
  16: "boolean", 20: "number", 21: "number", 23: "number", 700: "number", 701: "number", 1700: "number",
  1082: "time", 1114: "time", 1184: "time", 114: "json", 3802: "json",
};

class Undo extends Error {}

/**
 * Runs `work` as pulselake_reader, in a transaction that can read one project's events and nothing else.
 * It never commits: rolling back removes the row that names the project, and any setting the query changed on a
 * connection that other requests will use next.
 */
async function sandbox<T>(userId: string, projectId: string, work: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: { value: T } | undefined;
  try {
    await db().$client.begin(async (tx) => {
      const [opened] = await tx`select pulselake_private.open_sandbox(${userId}, ${projectId}) as ok`;
      if (!opened?.ok) throw new AppError(404, "NOT_FOUND", "This project no longer exists. Reload the page.");
      await tx.unsafe(`set transaction read only;
        set local statement_timeout = '${TIMEOUT_MS}ms';
        set local time zone 'UTC';
        set local search_path = pulselake;
        set local max_parallel_workers_per_gather = 0;
        set local role pulselake_reader`);
      result = { value: await work(tx) };
      throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return result!.value;
}

/**
 * Lets PostgreSQL parse the query without running it. It refuses text that holds more than one statement, reports
 * mistakes with their position, and names the type of every column.
 */
async function describe(tx: TransactionSql, sql: string): Promise<Column[]> {
  const { columns } = await tx.unsafe(sql).describe();
  return (columns ?? []).map((c) => ({ name: c.name, kind: KINDS[c.type] ?? "text" }));
}

/** Runs a query that has not been checked. Only the tests call it directly, to show what the database refuses by itself. */
export const runUnchecked = (userId: string, projectId: string, sql: string): Promise<QueryResult> =>
  sandbox(userId, projectId, async (tx) => {
    const columns = await describe(tx, sql);
    const startedAt = performance.now();
    const rows = await tx<{ cells: Cell[] | null }[]>`select cells from pulselake_private.run_sandboxed(${sql}, ${MAX_ROWS}, ${MAX_BYTES}, ${MAX_COST})`;
    const ms = performance.now() - startedAt;
    const kept = rows.flatMap((r) => (r.cells ? [r.cells] : []));
    return { columns, rows: kept, truncated: kept.length < rows.length, ms };
  });

/** Checks the query, then runs it. Failures the person can fix come back as SqlRefused or SqlFailed. */
export async function runQuery(userId: string, projectId: string, input: string): Promise<QueryResult> {
  const sql = await check(userId, projectId, input);
  try {
    return await runUnchecked(userId, projectId, sql);
  } catch (error) {
    throw explain(error);
  }
}

/** The checks without the run, for queries written by the AI. PostgreSQL also confirms that every column exists. */
export async function dryRun(userId: string, projectId: string, input: string): Promise<string> {
  const sql = await check(userId, projectId, input);
  try {
    await sandbox(userId, projectId, (tx) => describe(tx, sql));
  } catch (error) {
    throw explain(error);
  }
  return sql;
}

async function check(userId: string, projectId: string, input: string): Promise<string> {
  try {
    return checkSql(input);
  } catch (error) {
    if (!(error instanceof SqlUnreadable)) throw error;
    // Usually a typing mistake, and PostgreSQL explains those better. Parsing runs nothing, whatever the text says.
    try {
      await sandbox(userId, projectId, (tx) => describe(tx, input.trim()));
    } catch (reason) {
      const better = explain(reason);
      if (better instanceof SqlFailed && better.code === "42601") throw better;
    }
    throw error;
  }
}

type PgError = { code?: string; message?: string; hint?: string; position?: string | number };

function explain(error: unknown): unknown {
  if (error instanceof AppError) return error;
  const { code, message, hint, position } = error as PgError;
  if (!code || !message) return error;
  if (code === "57014") return new SqlFailed(code, `Stopped after ${TIMEOUT_MS / 1000} seconds.`, "Read a shorter period, for example with WHERE occurred_at >= now() - interval '1 day'.");
  if (code === "PL001") return new SqlFailed(code, "This query would read or produce too much.", "Use a shorter generate_series, or join on a condition.");
  if (code === "42501") return new SqlRefused("SQL Studio can only read the events of this project.");
  // Syntax and names (42), values (22), more than one row where one is expected (21), and unsupported features (0A).
  // These messages only repeat what the person wrote.
  if (/^(42|22|21|0A)/.test(code)) return new SqlFailed(code, sentence(message), hint, position ? Number(position) : undefined);
  return error;
}
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + (/[.?!]$/.test(text) ? "" : ".");
