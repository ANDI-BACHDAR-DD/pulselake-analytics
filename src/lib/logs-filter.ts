import { z } from "zod";

export const STATUS_FILTERS = { ok: "2xx and 3xx", "4xx": "4xx, refused", "5xx": "5xx, failed" } as const;
export const PERIODS = { "1h": "Last hour", "24h": "Last 24 hours", "7d": "Last 7 days", all: "All events" } as const;

/** Read from the address bar, so a filtered view can be shared or bookmarked. A value that makes no sense is ignored. */
const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === "" || Array.isArray(v) ? undefined : v), schema.optional()).catch(undefined);
export const filterSchema = z.object({
  q: one(z.string().trim().min(1).max(100)),
  service: one(z.string().max(100)),
  status: one(z.enum(["ok", "4xx", "5xx"])),
  slower: one(z.coerce.number().int().min(1).max(600_000)),
  period: one(z.enum(["1h", "24h", "7d", "all"])),
  /** Where the next page starts: the time and id of the last row shown. */
  before: one(z.string().regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z_[0-9a-f-]{36}$/)),
});
export type LogFilter = z.infer<typeof filterSchema>;

/** The address of the same view with some filters changed. Changing a filter starts again at the first page. */
export function logsHref(filter: LogFilter, change: Partial<LogFilter> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filter, before: undefined, ...change })) if (value !== undefined) params.set(key, String(value));
  const query = params.toString();
  return query ? `/dashboard/logs?${query}` : "/dashboard/logs";
}
