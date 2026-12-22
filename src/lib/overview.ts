import { asc, desc, eq, sql } from "drizzle-orm";
import { asUser, type Tx } from "./db/client";
import { eventLogs, projects, savedQueries } from "./db/schema";
import type { LatencyBucket } from "./telemetry/percentile";

export type PartitionStat = { name: string; start: Date | null; projectRows: number; totalBytes: number; brinBytes: number; btreeEstimateBytes: number };

/** 42 buckets of 4 hours: 7 days, with enough events in each for a P99 to mean something. */
const BUCKET_HOURS = 4;
const BUCKETS = 42;

async function totals(tx: Tx, projectId: string) {
  const [row] = await tx.execute<{ events: number; errors: number; p: number[] | null }>(sql`
    select count(*)::int as events, (count(*) filter (where status_code >= 500))::int as errors,
           percentile_cont(array[0.5, 0.95, 0.99]) within group (order by latency_ms) as p
    from pulselake.event_logs where project_id = ${projectId} and occurred_at >= now() - interval '7 days'`);
  const [p50 = 0, p95 = 0, p99 = 0] = row?.p ?? [];
  const events = row?.events ?? 0;
  return { events, errorRate: events ? (100 * (row?.errors ?? 0)) / events : 0, p50, p95, p99 };
}

async function latencyBuckets(tx: Tx, projectId: string): Promise<LatencyBucket[]> {
  // generate_series first, so a quiet period shows as an empty bucket instead of closing the gap.
  const rows = await tx.execute<{ start: string; events: number; errors: number; p: number[] | null }>(sql`
    with buckets as (
      select now() - make_interval(hours => ${BUCKET_HOURS}::int * (${BUCKETS}::int - n)) as start from generate_series(0, ${BUCKETS}::int - 1) n
    )
    select b.start, count(e.id)::int as events, (count(e.id) filter (where e.status_code >= 500))::int as errors,
           percentile_cont(array[0.5, 0.95, 0.99]) within group (order by e.latency_ms) as p
    from buckets b
    left join pulselake.event_logs e on e.project_id = ${projectId} and e.occurred_at >= now() - interval '7 days'
      and e.occurred_at >= b.start and e.occurred_at < b.start + make_interval(hours => ${BUCKET_HOURS}::int)
    group by b.start order by b.start`);
  return rows.map(({ start, events, errors, p }) => ({ start: new Date(start), events, errors, p50: p?.[0] ?? 0, p95: p?.[1] ?? 0, p99: p?.[2] ?? 0 }));
}

async function partitions(tx: Tx, projectId: string): Promise<PartitionStat[]> {
  const rows = await tx.execute<{ partition_name: string; range_start: string | null; project_rows: string; total_bytes: string; brin_bytes: string; btree_estimate_bytes: string }>(
    sql`select * from pulselake_private.partition_stats(${projectId})`);
  return rows.map((r) => ({
    name: r.partition_name, start: r.range_start ? new Date(r.range_start) : null, projectRows: Number(r.project_rows),
    totalBytes: Number(r.total_bytes), brinBytes: Number(r.brin_bytes), btreeEstimateBytes: Number(r.btree_estimate_bytes),
  }));
}

/** Everything the workspace page shows, read as the signed-in user in one transaction. Null when they have no project. */
export const loadOverview = (userId: string) =>
  asUser(userId, async (tx) => {
    const [project] = await tx.select().from(projects).orderBy(asc(projects.createdAt)).limit(1);
    if (!project) return null;
    return {
      project,
      totals: await totals(tx, project.id),
      buckets: await latencyBuckets(tx, project.id),
      partitions: await partitions(tx, project.id),
      queries: await tx.select().from(savedQueries).where(eq(savedQueries.projectId, project.id)).orderBy(asc(savedQueries.createdAt)),
      latest: await tx.select().from(eventLogs).where(eq(eventLogs.projectId, project.id)).orderBy(desc(eventLogs.occurredAt)).limit(12),
    };
  });
