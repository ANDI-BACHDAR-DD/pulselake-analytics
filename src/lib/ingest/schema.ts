import { z } from "zod";

/** Shared by the ingestion API and the importer in the browser, so a row that passes the preview passes the server. */
export const MAX_BATCH = 1_000;
export const MAX_BODY_BYTES = 1_000_000;
/**
 * jsonb can take over six times the space of its text: [1,1,1] stores a 12-byte number for every two characters.
 * 2,500 characters is the most that always fits the 16 kB the database allows.
 */
export const MAX_METADATA_CHARS = 2_500;
const FUTURE_TOLERANCE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/** PostgreSQL text cannot hold a NUL, and jsonb refuses half of a surrogate pair. Both are legal in JSON. */
const storable = (text: string) => !text.includes("\0") && text.isWellFormed();
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max, `At most ${max} characters.`).refine(storable, "Contains characters that cannot be stored.");

const metadata = z.record(z.string(), z.json()).superRefine((value, context) => {
  const json = JSON.stringify(value);
  if (json.length > MAX_METADATA_CHARS) context.addIssue({ code: "custom", message: `At most ${MAX_METADATA_CHARS} characters of JSON.` });
  // JSON.stringify writes exactly the characters that cannot be stored as \u escapes. A literal backslash is doubled, so it cannot be mistaken for one.
  if (/(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f])/.test(json)) context.addIssue({ code: "custom", message: "Contains characters that cannot be stored." });
});

export const eventSchema = z.strictObject({
  event_name: text(100),
  service: text(100),
  endpoint: text(300).nullish(),
  status_code: z.int("Must be a whole number.").min(100, "Must be 100 to 599.").max(599, "Must be 100 to 599.").default(200),
  latency_ms: z.number().min(0, "Must not be negative.").max(86_400_000, "At most one day.").transform(Math.round).default(0),
  user_id: text(200).nullish(),
  metadata: metadata.default({}),
  occurred_at: z.iso.datetime({ offset: true, error: "Use an ISO 8601 time with a time zone, such as 2026-12-22T09:30:00Z." }).optional(),
});
export type IncomingEvent = z.input<typeof eventSchema>;

/** One row of event_logs, in the database's own column names. */
export type EventRow = {
  id: string; event_name: string; service: string; endpoint: string | null; status_code: number; latency_ms: number;
  user_identifier: string | null; metadata: Record<string, unknown>; occurred_at: string;
};

/**
 * A batch for a project that keeps events for `retentionDays`. All or nothing: a half-stored batch would leave the
 * client unable to tell what to resend. Each event gets its id here, before it is buffered, which is what makes storing
 * it twice harmless.
 */
export const batchSchema = (retentionDays: number, now = new Date()) => {
  const oldest = now.getTime() - retentionDays * DAY_MS;
  const newest = now.getTime() + FUTURE_TOLERANCE_MS;
  const event = eventSchema.transform((e, context): EventRow => {
    const at = e.occurred_at === undefined ? now.getTime() : Date.parse(e.occurred_at);
    if (at < oldest) context.addIssue({ code: "custom", path: ["occurred_at"], message: `Older than the ${retentionDays} days this project keeps.` });
    if (at > newest) context.addIssue({ code: "custom", path: ["occurred_at"], message: "In the future. Check the sender's clock." });
    return {
      id: crypto.randomUUID(), event_name: e.event_name, service: e.service, endpoint: e.endpoint ?? null, status_code: e.status_code,
      latency_ms: e.latency_ms, user_identifier: e.user_id ?? null, metadata: e.metadata, occurred_at: new Date(at).toISOString(),
    };
  });
  const list = z.array(event).min(1, "Send at least one event.").max(MAX_BATCH, `At most ${MAX_BATCH} events per request.`);
  // Both { "events": [...] } and a bare array.
  return z.preprocess((body) => (Array.isArray(body) ? { events: body } : body), z.object({ events: list })).transform((body) => body.events);
};
