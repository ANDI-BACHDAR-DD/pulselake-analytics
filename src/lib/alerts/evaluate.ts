import { sql, type SQL } from "drizzle-orm";
import { asServer, type Tx } from "@/lib/db/client";
import { MIN_SAMPLE } from "./describe";

export type Evaluation = { opened: number; resolved: number };

/**
 * Measures every active rule over its window and brings the incidents in line, in one statement:
 *   above the threshold      opens an incident, or raises the peak of the one that is already open
 *   back under, or paused    resolves the open one
 * The unique index on open incidents (one per rule) makes this safe to run twice at the same time.
 */
export async function evaluateIn(tx: Tx, scope: { projectIds: readonly string[] } | "all", now = new Date()): Promise<Evaluation> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const inScope: SQL = scope === "all" ? sql`true` : sql`r.project_id = any (${sql.param(`{${scope.projectIds.join(",")}}`)}::uuid[])`;
  const [row] = await tx.execute<{ opened: number; resolved: number }>(sql`
    with measured as (
      select r.id, r.project_id, m.value, r.is_active and m.value > r.threshold as firing
      from pulselake.alert_rules r
      cross join lateral (
        select case
          when r.metric = 'EVENT_COUNT' then count(*)::numeric
          when count(*) < ${MIN_SAMPLE}::int then null
          when r.metric = 'ERROR_RATE_PERCENT' then round(100.0 * count(*) filter (where e.status_code >= 500) / count(*), 1)
          else round((percentile_cont(0.99) within group (order by e.latency_ms))::numeric)
        end as value
        from pulselake.event_logs e
        where e.project_id = r.project_id and e.occurred_at > ${at} - make_interval(mins => r.window_minutes) and e.occurred_at <= ${at}
      ) m
      where ${inScope}
    ), fired as (
      insert into pulselake.alert_incidents as i (rule_id, project_id, observed_value, triggered_at)
      select id, project_id, value, ${at} from measured where firing
      on conflict (rule_id) where status = 'FIRING' do update set observed_value = greatest(i.observed_value, excluded.observed_value)
      returning xmax = 0 as is_new
    ), resolved as (
      update pulselake.alert_incidents i set status = 'RESOLVED', resolved_at = greatest(${at}, i.triggered_at)
      from measured m where i.rule_id = m.id and i.status = 'FIRING' and m.firing is not true
      returning 1
    )
    select (select count(*) from fired where is_new)::int as opened, (select count(*) from resolved)::int as resolved`);
  return row ?? { opened: 0, resolved: 0 };
}

export const evaluateAlerts = (scope: { projectIds: readonly string[] } | "all", now?: Date): Promise<Evaluation> => asServer((tx) => evaluateIn(tx, scope, now));
