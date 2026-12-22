/** Linear interpolation between the two nearest values: the same definition as PostgreSQL's percentile_cont. */
export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const below = sorted[Math.floor(position)] ?? 0;
  const above = sorted[Math.ceil(position)] ?? below;
  return below + (above - below) * (position - Math.floor(position));
}

export type LatencyBucket = { start: Date; events: number; errors: number; p50: number; p95: number; p99: number };

/** Groups events into equal time buckets. The dashboard does the same in SQL; the landing page has no database. */
export function bucketLatency(events: readonly { occurredAt: Date; latencyMs: number; statusCode: number }[], from: Date, bucketMs: number, count: number): LatencyBucket[] {
  return Array.from({ length: count }, (_, i) => {
    const start = from.getTime() + i * bucketMs;
    const inside = events.filter((e) => e.occurredAt.getTime() >= start && e.occurredAt.getTime() < start + bucketMs);
    const latencies = inside.map((e) => e.latencyMs);
    return {
      start: new Date(start), events: inside.length, errors: inside.filter((e) => e.statusCode >= 500).length,
      p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), p99: percentile(latencies, 0.99),
    };
  });
}
