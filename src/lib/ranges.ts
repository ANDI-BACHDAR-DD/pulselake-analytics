/** The periods the dashboard offers. Bucket sizes keep every chart between 30 and 48 points, enough events in each for a P99. */
export const RANGES = {
  "1h": { label: "Last hour", minutes: 60, bucketMinutes: 2, buckets: 30 },
  "24h": { label: "Last 24 hours", minutes: 1440, bucketMinutes: 30, buckets: 48 },
  "7d": { label: "Last 7 days", minutes: 10_080, bucketMinutes: 240, buckets: 42 },
} as const;
export type RangeKey = keyof typeof RANGES;

/** A search parameter can be anything, or appear twice. */
export const parseRange = (value: string | string[] | undefined): RangeKey => (typeof value === "string" && Object.hasOwn(RANGES, value) ? (value as RangeKey) : "7d");
