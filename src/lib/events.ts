import { sql } from "drizzle-orm";
import type { Tx } from "./db/client";
import type { TelemetryEvent } from "./telemetry/generate";

/**
 * Bulk insert through one JSON parameter. A VALUES list needs nine parameters per row and PostgreSQL allows 65,535 per
 * statement, so it would stop at about 7,000 events; this has no such limit and is parsed once.
 */
export async function insertEvents(tx: Tx, projectId: string, events: readonly TelemetryEvent[]): Promise<void> {
  if (events.length === 0) return;
  const rows = events.map((e) => ({
    event_name: e.eventName, service: e.service, endpoint: e.endpoint, status_code: e.statusCode, latency_ms: e.latencyMs,
    user_identifier: e.userIdentifier, metadata: e.metadata, occurred_at: e.occurredAt.toISOString(),
  }));
  await tx.execute(sql`
    insert into pulselake.event_logs (project_id, event_name, service, endpoint, status_code, latency_ms, user_identifier, metadata, occurred_at)
    select ${projectId}::uuid, r.event_name, r.service, r.endpoint, r.status_code, r.latency_ms, r.user_identifier, r.metadata, r.occurred_at
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
      as r(event_name text, service text, endpoint text, status_code integer, latency_ms integer, user_identifier text, metadata jsonb, occurred_at timestamptz)
    order by r.occurred_at`);
}
