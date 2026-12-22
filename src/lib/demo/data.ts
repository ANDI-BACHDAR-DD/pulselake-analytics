export const DEMO_EMAIL = "demo@pulselake.dev";
export const DEMO_OWNER = "Veloce Platform Team";

export const DEMO_PROJECT = {
  id: "5e1ec0de-7a11-4c3b-9d20-0c4ec0a71001",
  name: "Veloce Checkout API — Production",
  slug: "veloce-checkout-api-production",
  retentionDays: 30,
} as const;

/** Fixed ids, so the app can tell these from rules a visitor added and keep them. The first two catch both the outage in the demo week and the simulated spike. */
export const DEMO_RULES = [
  { id: "5e1ec0de-7a11-4c3b-9d20-0c4ec0a72001", metric: "ERROR_RATE_PERCENT", threshold: 5, windowMinutes: 5 },
  { id: "5e1ec0de-7a11-4c3b-9d20-0c4ec0a72002", metric: "P99_LATENCY_MS", threshold: 2000, windowMinutes: 5 },
  { id: "5e1ec0de-7a11-4c3b-9d20-0c4ec0a72003", metric: "EVENT_COUNT", threshold: 2000, windowMinutes: 60 },
] as const;
export const isDemoRule = (id: string) => DEMO_RULES.some((r) => r.id === id);

type Preset = { title: string; chartType: "TABLE" | "BAR" | "LINE"; sqlQuery: string };

/** Written the way an analyst would in SQL Studio: event_logs without a schema, and no project filter, which the platform adds. */
export const PRESET_QUERIES: readonly Preset[] = [
  {
    title: "P95 latency by endpoint",
    chartType: "BAR",
    sqlQuery: `SELECT endpoint,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)) AS p95_ms,
       count(*) AS requests
FROM event_logs
WHERE occurred_at >= now() - interval '7 days'
GROUP BY endpoint
ORDER BY p95_ms DESC`,
  },
  {
    title: "Hourly error rate, last 3 days",
    chartType: "LINE",
    sqlQuery: `SELECT date_trunc('hour', occurred_at) AS hour,
       round(100.0 * count(*) FILTER (WHERE status_code >= 500) / count(*), 1) AS error_rate_percent,
       count(*) AS requests
FROM event_logs
WHERE occurred_at >= now() - interval '3 days'
GROUP BY hour
ORDER BY hour`,
  },
  {
    title: "Checkout conversion funnel",
    chartType: "BAR",
    sqlQuery: `WITH steps AS (
  SELECT event_name, count(DISTINCT user_identifier) AS shoppers
  FROM event_logs
  WHERE status_code < 400
    AND event_name IN ('product_viewed', 'cart_item_added', 'checkout_started', 'payment_submitted', 'order_completed')
  GROUP BY event_name
)
SELECT event_name,
       shoppers,
       round(100.0 * shoppers / max(shoppers) OVER (), 1) AS percent_of_viewers
FROM steps
ORDER BY shoppers DESC`,
  },
  {
    title: "Which payment provider is failing?",
    chartType: "BAR",
    sqlQuery: `SELECT metadata->>'provider' AS provider,
       count(*) FILTER (WHERE status_code >= 500) AS failed,
       count(*) AS attempts,
       round(100.0 * count(*) FILTER (WHERE status_code >= 500) / count(*), 1) AS failure_percent
FROM event_logs
WHERE event_name = 'payment_submitted'
GROUP BY provider
ORDER BY failure_percent DESC`,
  },
  {
    title: "Slowest 20 requests",
    chartType: "TABLE",
    sqlQuery: `SELECT occurred_at, service, endpoint, status_code, latency_ms, metadata->>'region' AS region
FROM event_logs
ORDER BY latency_ms DESC
LIMIT 20`,
  },
];
