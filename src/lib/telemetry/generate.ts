import { createRandom, type Random } from "./random";

export type TelemetryEvent = {
  eventName: string;
  service: string;
  endpoint: string;
  statusCode: number;
  latencyMs: number;
  userIdentifier: string;
  metadata: Record<string, string | number | boolean>;
  occurredAt: Date;
};

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** Every step of a shopper's visit is one API call. That makes one table serve both latency charts and the funnel. */
const STEPS = {
  user_signed_in: { service: "auth-service", endpoint: "POST /api/auth/login", median: 120, spread: 0.35 },
  search_performed: { service: "search-service", endpoint: "GET /api/search", median: 145, spread: 0.45 },
  product_viewed: { service: "catalog-service", endpoint: "GET /api/products/:id", median: 42, spread: 0.4 },
  cart_item_added: { service: "cart-service", endpoint: "POST /api/cart/items", median: 64, spread: 0.35 },
  checkout_started: { service: "checkout-service", endpoint: "POST /api/checkout", median: 310, spread: 0.3 },
  payment_submitted: { service: "payment-service", endpoint: "POST /api/payments", median: 620, spread: 0.32 },
  order_completed: { service: "order-service", endpoint: "POST /api/orders", median: 95, spread: 0.35 },
} as const;
type Step = keyof typeof STEPS;

/** The provider whose outage the demo data contains. All providers are fictional. */
export const FAILING_PROVIDER = "northpay";
const PROVIDERS = ["cardlane", FAILING_PROVIDER, "tapwallet"] as const;
const REGIONS = ["ap-southeast-1", "us-east-1", "eu-west-1"] as const;
const DEVICES = ["mobile", "mobile", "desktop", "tablet"] as const;
const SEARCHES = ["trail shoes", "rain jacket", "running vest", "headlamp", "merino socks", "hydration flask"] as const;

/** Traffic follows the day: quiet around 02:00 UTC, busiest around 14:00. */
const daylight = (time: number) => 0.3 + 0.7 * ((1 + Math.cos(((new Date(time).getUTCHours() - 14) / 24) * 2 * Math.PI)) / 2);

export type Incident = { start: Date; end: Date };

/** One shopper's visit, step by step, until they buy, give up, or hit an error. */
function visit(random: Random, startedAt: number, incident: Incident | undefined): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  const user = `usr_${random.id(8)}`;
  const shared = { region: random.pick(REGIONS), device: random.pick(DEVICES) };
  let clock = startedAt;

  const call = (step: Step, statusCode: number, metadata: TelemetryEvent["metadata"] = {}, slowdown = 1) => {
    const { service, endpoint, median, spread } = STEPS[step];
    const latencyMs = Math.round(random.latency(median, spread) * slowdown);
    events.push({
      eventName: step, service, endpoint, statusCode, latencyMs, userIdentifier: user,
      metadata: { ...shared, request_id: `req_${random.id(12)}`, ...metadata }, occurredAt: new Date(clock),
    });
    clock += latencyMs + random.between(4_000, 55_000);
    return statusCode < 400;
  };
  /** Mostly the normal answer, now and then one of the failures this endpoint really has. */
  const status = (ok: number, failures: readonly (readonly [code: number, probability: number])[]) => {
    let roll = random.next();
    for (const [code, probability] of failures) if ((roll -= probability) < 0) return code;
    return ok;
  };

  if (random.chance(0.25)) call("user_signed_in", status(200, [[401, 0.07], [500, 0.004]]));
  if (random.chance(0.45)) call("search_performed", status(200, [[500, 0.006]]), { query: random.pick(SEARCHES), results: random.integer(0, 48) });
  const views = random.integer(1, 3);
  for (let i = 0; i < views; i += 1) call("product_viewed", status(200, [[404, 0.012], [500, 0.003]]), { product_id: `sku_${random.integer(100, 180)}` });

  if (!random.chance(0.46) || !call("cart_item_added", status(201, [[409, 0.025], [500, 0.004]]), { quantity: random.integer(1, 3) })) return events;

  const amount = { amount_cents: random.integer(1_900, 24_900), currency: random.pick(["USD", "SGD", "EUR"] as const) };
  const during = () => incident !== undefined && clock >= incident.start.getTime() && clock < incident.end.getTime();
  if (!random.chance(0.66) || !call("checkout_started", status(200, [[500, 0.008]]), amount, during() ? random.between(2, 4) : 1)) return events;
  if (!random.chance(0.86)) return events;

  // A failed payment is tried again up to twice, which is what makes an outage look like a traffic spike too.
  const provider = random.pick(PROVIDERS);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const outage = during() && provider === FAILING_PROVIDER;
    const code = outage ? status(200, [[504, 0.5], [502, 0.22]]) : status(200, [[402, 0.05], [502, 0.006]]);
    const paid = call("payment_submitted", code, { ...amount, provider, attempt, ...(code >= 500 && { error: code === 504 ? "upstream_timeout" : "bad_gateway" }) }, outage ? random.between(3, 5.5) : 1);
    if (paid) {
      call("order_completed", status(201, [[500, 0.004]]), { ...amount, provider });
      break;
    }
    if (!random.chance(0.6)) break;
  }
  return events;
}

/**
 * Realistic shop traffic ending at `now`: exactly `total` events over `days` days, following the time of day, with one
 * 45-minute payment outage about two days ago. Nothing is ever dated in the future.
 */
export function generateTraffic({ now, days = 7, total = 2_500, seed = 20_261 }: { now: Date; days?: number; total?: number; seed?: number }): { events: TelemetryEvent[]; incident: Incident } {
  const random = createRandom(seed);
  const end = now.getTime();
  const begin = end - days * 24 * HOUR;
  const incidentStart = end - Math.min(52, days * 12) * HOUR;
  const incident = { start: new Date(incidentStart), end: new Date(incidentStart + 45 * MINUTE) };

  const events: TelemetryEvent[] = [];
  const add = (startedAt: number) => events.push(...visit(random, startedAt, incident).filter((e) => e.occurredAt.getTime() <= end));

  // A promotion was running when the provider failed, so the outage window is busy.
  const duringOutage = Math.round(total / 35);
  for (let i = 0; i < duringOutage; i += 1) add(random.between(incidentStart - 3 * MINUTE, incidentStart + 42 * MINUTE));
  while (events.length < total) {
    const startedAt = random.between(begin, end);
    if (random.chance(daylight(startedAt))) add(startedAt);
  }
  // Only the last visit is cut short, from its end, so no step is ever missing the one before it.
  events.length = total;
  return { events: events.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()), incident };
}

/**
 * A checkout incident in progress: `total` requests from the last four minutes. Shopping carries on as usual, while
 * about half of all checkouts take 1,200 to 3,500 ms and a good part of those end in 502 or 504.
 */
export function generateSpike({ now, total = 500, seed = now.getTime() }: { now: Date; total?: number; seed?: number }): TelemetryEvent[] {
  const random = createRandom(seed);
  const steps = Object.keys(STEPS) as [Step, ...Step[]];
  return Array.from({ length: total }, () => {
    // Checkout gets a third of the traffic: everyone whose payment page hangs tries again.
    const step = random.chance(0.34) ? "checkout_started" : random.pick(steps);
    const { service, endpoint, median, spread } = STEPS[step];
    const stuck = step === "checkout_started" && random.chance(0.55);
    const failed = stuck && random.chance(0.6);
    const statusCode = failed ? random.pick([502, 504] as const) : 200;
    return {
      eventName: step, service, endpoint, statusCode,
      latencyMs: stuck ? random.integer(1_200, 3_500) : random.latency(median, spread),
      userIdentifier: `usr_${random.id(8)}`,
      metadata: { region: random.pick(REGIONS), device: random.pick(DEVICES), request_id: `req_${random.id(12)}`, simulated: true, ...((step === "payment_submitted" || step === "order_completed") && { provider: random.pick(PROVIDERS) }), ...(failed && { error: statusCode === 504 ? "upstream_timeout" : "bad_gateway" }) },
      occurredAt: new Date(now.getTime() - random.between(0, 4 * MINUTE)),
    };
  }).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}
