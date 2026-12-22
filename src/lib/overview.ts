import { asc, count, desc, eq, sql } from "drizzle-orm";
import { asUser, type Tx } from "./db/client";
import { alertIncidents, eventLogs, savedQueries } from "./db/schema";
import { RANGES, type RangeKey } from "./ranges";
import type { LatencyBucket } from "./telemetry/percentile";

/** `errors` are 5xx, `refused` are 4xx. What is left succeeded. */
export type Bucket = LatencyBucket & { refused: number };
export type EndpointStat = { endpoint: string; events: number; errorRate: number; p50: number; p95: number; p99: number };

async function totals(tx: Tx, projectId: string, minutes: number) {
  const [row] = await tx.execute<{ events: number; errors: number; p: number[] | null }>(sql`
    select count(*)::int as events, (count(*) filter (where status_code >= 500))::int as errors,
           percentile_cont(array[0.5, 0.95, 0.99]) within group (order by latency_ms) as p
    from pulselake.event_logs where project_id = ${projectId} and occurred_at >= now() - make_interval(mins => ${minutes}::int)`);
  const [p50 = 0, p95 = 0, p99 = 0] = row?.p ?? [];
  const events = row?.events ?? 0;
  return { events, errorRate: events ? (100 * (row?.errors ?? 0)) / events : 0, p50, p95, p99 };
}

async function timeline(tx: Tx, projectId: string, { minutes, bucketMinutes, buckets }: (typeof RANGES)[RangeKey]): Promise<Bucket[]> {
  // generate_series first, so a quiet period shows as an empty bucket instead of closing the gap.
  const rows = await tx.execute<{ start: string; events: number; errors: number; refused: number; p: number[] | null }>(sql`
    with buckets as (
      select now() - make_interval(mins => ${bucketMinutes}::int * (${buckets}::int - n)) as start from generate_series(0, ${buckets}::int - 1) n
    )
    select b.start, count(e.id)::int as events, (count(e.id) filter (where e.status_code >= 500))::int as errors,
           (count(e.id) filter (where e.status_code between 400 and 499))::int as refused,
           percentile_cont(array[0.5, 0.95, 0.99]) within group (order by e.latency_ms) as p
    from buckets b
    left join pulselake.event_logs e on e.project_id = ${projectId} and e.occurred_at >= now() - make_interval(mins => ${minutes}::int)
      and e.occurred_at >= b.start and e.occurred_at < b.start + make_interval(mins => ${bucketMinutes}::int)
    group by b.start order by b.start`);
  return rows.map(({ start, events, errors, refused, p }) => ({ start: new Date(start), events, errors, refused, p50: p?.[0] ?? 0, p95: p?.[1] ?? 0, p99: p?.[2] ?? 0 }));
}

async function slowest(tx: Tx, projectId: string, minutes: number): Promise<EndpointStat[]> {
  const rows = await tx.execute<{ endpoint: string; events: number; error_rate: number; p: number[] }>(sql`
    select endpoint, count(*)::int as events, (100.0 * count(*) filter (where status_code >= 500) / count(*))::float8 as error_rate,
           percentile_cont(array[0.5, 0.95, 0.99]) within group (order by latency_ms) as p
    from pulselake.event_logs
    where project_id = ${projectId} and endpoint is not null and occurred_at >= now() - make_interval(mins => ${minutes}::int)
    group by endpoint order by percentile_cont(0.95) within group (order by latency_ms) desc, endpoint limit 8`);
  return rows.map(({ endpoint, events, error_rate, p }) => ({ endpoint, events, errorRate: error_rate, p50: p[0] ?? 0, p95: p[1] ?? 0, p99: p[2] ?? 0 }));
}

/** Everything the overview shows about one project, read as the signed-in user in one transaction. */
export const loadOverview = (userId: string, projectId: string, range: RangeKey) =>
  asUser(userId, async (tx) => {
    const period = RANGES[range];
    return {
      totals: await totals(tx, projectId, period.minutes),
      buckets: await timeline(tx, projectId, period),
      slowest: await slowest(tx, projectId, period.minutes),
      queries: await tx.select().from(savedQueries).where(eq(savedQueries.projectId, projectId)).orderBy(asc(savedQueries.createdAt)),
      latest: await tx.select().from(eventLogs).where(eq(eventLogs.projectId, projectId)).orderBy(desc(eventLogs.occurredAt)).limit(8),
    };
  });

/** For the number next to "Alerts" in the navigation. */
export const countFiring = (userId: string, projectId: string): Promise<number> =>
  asUser(userId, async (tx) => (await tx.select({ n: count() }).from(alertIncidents).where(sql`${alertIncidents.projectId} = ${projectId} and ${alertIncidents.status} = 'FIRING'`))[0]?.n ?? 0);
