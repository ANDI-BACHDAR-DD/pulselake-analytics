import type { IncomingEvent } from "@/lib/ingest/schema";
import type { Table } from "./parse";

export const FIELDS = [
  { name: "event_name", label: "Event name", required: true, aliases: ["event", "event_type", "action", "name", "type"] },
  { name: "service", label: "Service", required: true, aliases: ["service_name", "app", "source", "application"] },
  { name: "occurred_at", label: "Time", required: false, aliases: ["timestamp", "time", "ts", "date", "datetime", "created_at", "event_time"] },
  { name: "endpoint", label: "Endpoint", required: false, aliases: ["path", "url", "route", "page"] },
  { name: "status_code", label: "Status code", required: false, aliases: ["status", "http_status", "code"] },
  { name: "latency_ms", label: "Latency (ms)", required: false, aliases: ["latency", "duration", "duration_ms", "response_time", "response_time_ms"] },
  { name: "user_id", label: "User", required: false, aliases: ["user", "user_identifier", "customer_id", "visitor_id", "session_id"] },
] as const;
export type FieldName = (typeof FIELDS)[number]["name"];
/** Column for each field. An empty string means none; event name and service can then take one fixed value. */
export type Mapping = Record<FieldName, string>;
export type Fixed = { event_name: string; service: string };

const normal = (name: string) => name.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** Matches columns to fields by name. Each column is used once, exact names before similar ones. */
export function guessMapping(columns: readonly string[]): Mapping {
  const free = new Map(columns.map((c) => [normal(c), c]));
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.name, ""])) as Mapping;
  const take = (field: FieldName, name: string) => {
    const column = free.get(name);
    if (column === undefined || mapping[field]) return;
    mapping[field] = column;
    free.delete(name);
  };
  for (const f of FIELDS) take(f.name, f.name);
  for (const f of FIELDS) for (const alias of f.aliases) take(f.name, alias);
  return mapping;
}

const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/** ISO text, or a Unix time in seconds or milliseconds. Text without a time zone is read as UTC. */
export function readTime(value: unknown): number {
  if (typeof value === "number" || (typeof value === "string" && /^\d{9,13}(\.\d+)?$/.test(value.trim()))) {
    const number = Number(value);
    return number < 1e11 ? number * 1000 : number;
  }
  const text = String(value).trim();
  const iso = text.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2");
  return Date.parse(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(iso) ? `${iso}Z` : iso);
}

/** A number written as text becomes a number. Anything else stays as it is, so validation can point at it. */
const readNumber = (value: unknown) => (typeof value === "string" && Number.isFinite(Number(value)) ? Number(value) : value);

/**
 * Turns rows into events. Columns nobody mapped are kept in metadata, so nothing in the file is lost. With `shiftTo`,
 * all times move together so that the newest row lands there: a sample from last year then shows up on the dashboard.
 */
export function toEvents(table: Table, mapping: Mapping, fixed: Fixed, shiftTo?: number): Record<keyof IncomingEvent, unknown>[] {
  const used = new Set(Object.values(mapping).filter(Boolean));
  const rest = table.columns.filter((c) => !used.has(c));
  const times = table.rows.map((row) => (mapping.occurred_at && !blank(row[mapping.occurred_at]) ? readTime(row[mapping.occurred_at]) : undefined));
  const newest = times.reduce<number>((max, t) => (t !== undefined && t > max ? t : max), -Infinity);
  const shift = shiftTo !== undefined && Number.isFinite(newest) ? shiftTo - newest : 0;

  return table.rows.map((row, i) => {
    const value = (field: FieldName) => (mapping[field] && !blank(row[mapping[field]]) ? row[mapping[field]] : undefined);
    const asText = (field: FieldName) => { const v = value(field); return v === undefined ? undefined : typeof v === "object" ? JSON.stringify(v) : String(v); };
    const time = times[i];
    const kept = rest.filter((c) => !blank(row[c])).map((c) => [c, readNumber(row[c])] as const);
    // A file exported from PulseLake already has a metadata object. Its contents move up instead of nesting deeper.
    const metadata = kept.length === 1 && kept[0]![0] === "metadata" && typeof kept[0]![1] === "object" ? kept[0]![1] : Object.fromEntries(kept);
    return {
      event_name: asText("event_name") ?? fixed.event_name, service: asText("service") ?? fixed.service, endpoint: asText("endpoint"),
      status_code: readNumber(value("status_code")), latency_ms: readNumber(value("latency_ms")), user_id: asText("user_id"),
      occurred_at: time === undefined ? undefined : Number.isFinite(time + shift) && Math.abs(time + shift) < 8.64e15 ? new Date(time + shift).toISOString() : "invalid",
      metadata,
    };
  });
}
