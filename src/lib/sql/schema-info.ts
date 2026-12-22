import { sql } from "drizzle-orm";
import { asUser } from "@/lib/db/client";

export const COLUMNS = [
  { name: "occurred_at", type: "timestamptz" }, { name: "event_name", type: "text" }, { name: "service", type: "text" }, { name: "endpoint", type: "text" },
  { name: "status_code", type: "integer" }, { name: "latency_ms", type: "integer" }, { name: "user_identifier", type: "text" }, { name: "metadata", type: "jsonb" },
  { name: "id", type: "uuid" }, { name: "project_id", type: "uuid" },
] as const;

export type MetadataKey = { key: string; type: string; example: string };
/** What this project's events look like: enough to write a query for them, for people and for the AI. */
export type EventShape = { eventNames: string[]; services: string[]; metadataKeys: MetadataKey[] };

/** Read from the 1,000 newest events. A key that has not been sent lately is not worth offering. */
export const loadShape = (userId: string, projectId: string): Promise<EventShape> =>
  asUser(userId, async (tx) => {
    const [row] = await tx.execute<{ event_names: string[] | null; services: string[] | null; keys: MetadataKey[] | null }>(sql`
      with recent as materialized (
        select event_name, service, metadata from pulselake.event_logs where project_id = ${projectId} order by occurred_at desc limit 1000
      ), names as (select event_name from recent group by 1 order by count(*) desc limit 30),
      services as (select service from recent group by 1 order by count(*) desc limit 30),
      keys as (
        select k.key, min(jsonb_typeof(k.value)) as type, left(min(k.value #>> '{}'), 40) as example, count(*) as uses
        from recent, jsonb_each(metadata) as k (key, value) where jsonb_typeof(k.value) <> 'null' and char_length(k.key) <= 60
        group by k.key order by count(*) desc, k.key limit 30
      )
      select (select array_agg(event_name) from names) as event_names, (select array_agg(service) from services) as services,
             (select json_agg(json_build_object('key', key, 'type', type, 'example', example) order by uses desc, key) from keys) as keys`);
    return { eventNames: row?.event_names ?? [], services: row?.services ?? [], metadataKeys: row?.keys ?? [] };
  });
