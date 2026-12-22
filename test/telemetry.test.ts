import { describe, expect, it } from "vitest";
import { toRow } from "@/lib/events";
import { batchSchema } from "@/lib/ingest/schema";
import { FAILING_PROVIDER, generateSpike, generateTraffic } from "@/lib/telemetry/generate";
import { bucketLatency, percentile } from "@/lib/telemetry/percentile";

const now = new Date("2026-12-22T09:00:00Z");
const { events, incident } = generateTraffic({ now });
const share = (list: typeof events) => list.filter((e) => e.statusCode >= 500).length / list.length;

describe("demo traffic", () => {
  it("is exactly 2,500 events inside the past 7 days, oldest first", () => {
    expect(events).toHaveLength(2_500);
    const times = events.map((e) => e.occurredAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[0]).toBeGreaterThanOrEqual(now.getTime() - 7 * 86_400_000 - 180_000);
    expect(times.at(-1)).toBeLessThanOrEqual(now.getTime());
    // Recent enough that the shortest dashboard range has something to show.
    expect(times.filter((t) => t > now.getTime() - 24 * 3_600_000).length).toBeGreaterThan(150);
  });

  it("is the same for the same seed and different for another", () => {
    expect(generateTraffic({ now }).events).toEqual(events);
    expect(generateTraffic({ now, seed: 7 }).events).not.toEqual(events);
  });

  it("narrows at every step of the funnel", () => {
    const shoppers = (name: string) => new Set(events.filter((e) => e.eventName === name).map((e) => e.userIdentifier));
    const steps = ["product_viewed", "cart_item_added", "checkout_started", "payment_submitted", "order_completed"].map(shoppers);
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i]!.size).toBeLessThan(steps[i - 1]!.size);
      expect([...steps[i]!].every((user) => steps[i - 1]!.has(user))).toBe(true);
    }
    expect(steps.at(-1)!.size).toBeGreaterThan(50);
  });

  it("has a healthy baseline and one outage that points at one provider", () => {
    const inside = events.filter((e) => e.occurredAt >= incident.start && e.occurredAt < incident.end);
    const outside = events.filter((e) => e.occurredAt < incident.start || e.occurredAt >= incident.end);
    expect(share(outside)).toBeLessThan(0.02);
    expect(share(inside)).toBeGreaterThan(0.05);
    expect(percentile(inside.map((e) => e.latencyMs), 0.99)).toBeGreaterThan(1_500);
    const timeouts = events.filter((e) => e.statusCode === 504);
    expect(timeouts.length).toBeGreaterThan(5);
    expect(timeouts.every((e) => e.metadata.provider === FAILING_PROVIDER)).toBe(true);
  });
});

describe("percentile", () => {
  it("interpolates like percentile_cont", () => {
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([40, 10, 30, 20], 0.95)).toBeCloseTo(38.5);
    expect(percentile([7], 0.99)).toBe(7);
    expect(percentile([], 0.5)).toBe(0);
  });

  it("puts each event in one bucket", () => {
    const buckets = bucketLatency(events, new Date(now.getTime() - 7 * 86_400_000), 4 * 3_600_000, 42);
    expect(buckets.reduce((sum, b) => sum + b.events, 0)).toBeGreaterThan(2_480);
    expect(buckets.every((b) => b.p50 <= b.p95 && b.p95 <= b.p99)).toBe(true);
  });
});

describe("traffic spike", () => {
  const spike = generateSpike({ now, seed: 1 });
  const checkout = spike.filter((e) => e.endpoint === "POST /api/checkout");
  it("is 500 events from the last four minutes, with checkout in trouble", () => {
    expect(spike).toHaveLength(500);
    expect(spike.every((e) => e.occurredAt <= now && e.occurredAt.getTime() >= now.getTime() - 4 * 60_000)).toBe(true);
    const failed = spike.filter((e) => e.statusCode >= 500);
    expect(failed.length / spike.length).toBeGreaterThan(0.05);
    expect(failed.every((e) => [502, 504].includes(e.statusCode) && e.endpoint === "POST /api/checkout" && e.latencyMs >= 1_200 && e.latencyMs <= 3_500)).toBe(true);
    expect(percentile(checkout.map((e) => e.latencyMs), 0.5)).toBeGreaterThan(1_000);
    expect(percentile(spike.map((e) => e.latencyMs), 0.99)).toBeGreaterThan(2_500);
  });
  it("names a provider for every payment, like the rest of the demo data", () => {
    expect(spike.filter((e) => e.eventName === "payment_submitted").every((e) => typeof e.metadata.provider === "string")).toBe(true);
  });
  it("would pass the ingestion API's own rules", () => {
    const events = [...spike, ...events500()].map(toRow).map((r) => ({ event_name: r.event_name, service: r.service, endpoint: r.endpoint, status_code: r.status_code, latency_ms: r.latency_ms, user_id: r.user_identifier, metadata: r.metadata, occurred_at: r.occurred_at }));
    expect(batchSchema(30, now).safeParse(events).success).toBe(true);
  });
  const events500 = () => events.slice(0, 500);
});
