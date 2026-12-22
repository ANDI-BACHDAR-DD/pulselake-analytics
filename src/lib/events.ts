import { sql } from "drizzle-orm";
import type { Tx } from "./db/client";
import type { EventRow } from "./ingest/schema";
import type { TelemetryEvent } from "./telemetry/generate";

export const toRow = (e: TelemetryEvent): EventRow => ({
  id: crypto.randomUUID(), event_name: e.eventName, service: e.service, endpoint: e.endpoint, status_code: e.statusCode, latency_ms: e.latencyMs,
  user_identifier: e.userIdentifier, metadata: e.metadata, occurred_at: e.occurredAt.toISOString(),
});

export type Batch = { projectId: string; rows: readonly EventRow[] };

/**
 * Bulk insert through one JSON parameter. A VALUES list needs ten parameters per row and PostgreSQL allows 65,535 per
 * statement, so it would stop at about 6,500 events; this has no such limit and is parsed once.
 *
 * Storing the same event again does nothing, so a batch can safely be retried. The order matters for that too: two
 * workers storing the same events at once take the same locks in the same order and never deadlock.
 * Events of a project that was deleted in the meantime are left out. Returns how many rows were new.
 */
export async function insertEvents(tx: Tx, batches: readonly Batch[]): Promise<number> {
  const rows = batches.flatMap((b) => b.rows.map((row) => ({ ...row, project_id: b.projectId })));
  if (rows.length === 0) return 0;
  const [result] = await tx.execute<{ stored: number }>(sql`
    with stored as (
      insert into pulselake.event_logs (id, project_id, event_name, service, endpoint, status_code, latency_ms, user_identifier, metadata, occurred_at)
      select r.id, r.project_id, r.event_name, r.service, r.endpoint, r.status_code, r.latency_ms, r.user_identifier, r.metadata, r.occurred_at
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
        as r(id uuid, project_id uuid, event_name text, service text, endpoint text, status_code integer, latency_ms integer, user_identifier text, metadata jsonb, occurred_at timestamptz)
      join pulselake.projects p on p.id = r.project_id
      order by r.occurred_at, r.id
      on conflict (id, occurred_at) do nothing
      returning 1
    )
    select count(*)::int as stored from stored`);
  return result?.stored ?? 0;
}
