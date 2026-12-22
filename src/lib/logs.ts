import { sql, type SQL } from "drizzle-orm";
import { asUser } from "./db/client";
import type { LogFilter } from "./logs-filter";

export const PAGE_SIZE = 100;
const MINUTES = { "1h": 60, "24h": 1440, "7d": 10_080 } as const;
export type LogEntry = { id: string; at: string; eventName: string; service: string; endpoint: string | null; statusCode: number; latencyMs: number; user: string | null; metadata: Record<string, unknown> };
export type LogPage = { entries: LogEntry[]; next: string | null; services: string[] };

const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export const findLogs = (userId: string, projectId: string, filter: LogFilter): Promise<LogPage> =>
  asUser(userId, async (tx) => {
    // A search that matches nothing reads the whole period. It may not hold a connection for long.
    await tx.execute(sql`set local statement_timeout = '8s'`);
    const conditions: SQL[] = [sql`project_id = ${projectId}`];
    const period = filter.period ?? "7d";
    if (period !== "all") conditions.push(sql`occurred_at >= now() - make_interval(mins => ${MINUTES[period]}::int)`);
    if (filter.service) conditions.push(sql`service = ${filter.service}`);
    if (filter.status === "ok") conditions.push(sql`status_code < 400`);
    if (filter.status === "4xx") conditions.push(sql`status_code between 400 and 499`);
    if (filter.status === "5xx") conditions.push(sql`status_code >= 500`);
    if (filter.slower) conditions.push(sql`latency_ms >= ${filter.slower}`);
    if (filter.q) {
      const text = contains(filter.q);
      conditions.push(sql`(event_name ilike ${text} or endpoint ilike ${text} or user_identifier ilike ${text} or metadata::text ilike ${text})`);
    }
    if (filter.before) {
      const [at, id] = filter.before.split("_");
      conditions.push(sql`(occurred_at, id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    // One more than fits says whether there is a next page. Microseconds are kept: two events can share a millisecond.
    const rows = await tx.execute<{ id: string; at: string; event_name: string; service: string; endpoint: string | null; status_code: number; latency_ms: number; user_identifier: string | null; metadata: Record<string, unknown> }>(sql`
      select id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, event_name, service, endpoint, status_code, latency_ms, user_identifier, metadata
      from pulselake.event_logs where ${sql.join(conditions, sql` and `)} order by occurred_at desc, id desc limit ${PAGE_SIZE + 1}`);
    const services = await tx.execute<{ service: string }>(sql`select distinct service from pulselake.event_logs where project_id = ${projectId} order by service limit 100`);
    const entries = rows.slice(0, PAGE_SIZE).map((r): LogEntry => ({
      id: r.id, at: r.at, eventName: r.event_name, service: r.service, endpoint: r.endpoint, statusCode: r.status_code, latencyMs: r.latency_ms, user: r.user_identifier, metadata: r.metadata,
    }));
    const last = entries.at(-1);
    return { entries, next: rows.length > PAGE_SIZE && last ? `${last.at}_${last.id}` : null, services: services.map((s) => s.service) };
  });
