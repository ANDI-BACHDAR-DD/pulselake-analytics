import { formatNumber } from "@/lib/utils";

export const METRICS = {
  ERROR_RATE_PERCENT: { label: "Error rate (5xx)", unit: "%", max: 100, example: 5 },
  P99_LATENCY_MS: { label: "P99 latency", unit: " ms", max: 600_000, example: 1000 },
  EVENT_COUNT: { label: "Number of events", unit: "", max: 1_000_000, example: 1000 },
} as const;
export type Metric = keyof typeof METRICS;
export const WINDOWS = [5, 15, 60] as const;

/** A rate over a handful of requests is noise: one failure out of two would be 50%. */
export const MIN_SAMPLE = 10;

export const formatValue = (metric: Metric, value: number) => `${formatNumber(value)}${METRICS[metric].unit}`;
export const windowLabel = (minutes: number) => (minutes === 60 ? "1 hour" : `${minutes} minutes`);
/** Rules are named after what they check, so a list of them needs no other explanation. */
export const ruleName = (metric: Metric, threshold: number, windowMinutes: number) => `${METRICS[metric].label} above ${formatValue(metric, threshold)} over ${windowLabel(windowMinutes)}`;
