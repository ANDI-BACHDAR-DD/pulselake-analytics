import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { formatValue, MIN_SAMPLE, ruleName } from "@/lib/alerts/describe";
import { evaluateAlerts } from "@/lib/alerts/evaluate";
import { createRule, deleteRule, loadAlerts, setRuleActive } from "@/lib/alerts/rules";
import { asServer } from "@/lib/db/client";
import { alertRules } from "@/lib/db/schema";
import { countFiring } from "@/lib/overview";
import { generateSpike } from "@/lib/telemetry/generate";
import { toRow } from "@/lib/events";
import { admin, createProject, event, signUp, store } from "./support/fixtures";

let ana: string;
let ben: string;
let project: string;
const MINUTE = 60_000;
const minutesAgo = (n: number) => new Date(Date.now() - n * MINUTE);
const many = (n: number, at: Date, overrides: Parameters<typeof event>[1] = {}) => Array.from({ length: n }, () => event(at, overrides));
const check = (now?: Date) => evaluateAlerts({ projectIds: [project] }, now);
const incidents = async () => (await loadAlerts(ana, project)).incidents;

beforeAll(async () => { [ana, ben] = [(await signUp()).id, (await signUp()).id]; });
beforeEach(async () => { project = await createProject(ana); });
afterAll(() => admin.end());

describe("checking rules", () => {
  it("fires once, keeps the peak while it lasts, and resolves when the window has passed", async () => {
    await createRule(ana, project, { metric: "ERROR_RATE_PERCENT", threshold: 5, windowMinutes: 5 });
    await store(project, [...many(18, minutesAgo(1)), ...many(2, minutesAgo(1), { status_code: 502 })]);
    expect(await check()).toEqual({ opened: 1, resolved: 0 });
    expect(await countFiring(ana, project)).toBe(1);

    await store(project, many(5, minutesAgo(1), { status_code: 504 }));
    expect(await check()).toEqual({ opened: 0, resolved: 0 });
    await store(project, many(20, minutesAgo(1)));
    await check();
    // 7 of 25 was the worst; 7 of 45 now does not lower it.
    expect(await incidents()).toMatchObject([{ status: "FIRING", observedValue: 28 }]);

    const later = new Date(Date.now() + 10 * MINUTE);
    expect(await check(later)).toEqual({ opened: 0, resolved: 1 });
    expect(await incidents()).toMatchObject([{ status: "RESOLVED", observedValue: 28, resolvedAt: later }]);
    // The same trouble later on is a new incident.
    await store(project, many(20, minutesAgo(0), { status_code: 500 }));
    expect(await check()).toEqual({ opened: 1, resolved: 0 });
    expect((await incidents()).map((i) => i.status)).toEqual(["FIRING", "RESOLVED"]);
  });

  it("measures latency and volume, above the threshold and not at it", async () => {
    await createRule(ana, project, { metric: "P99_LATENCY_MS", threshold: 900, windowMinutes: 5 });
    await createRule(ana, project, { metric: "EVENT_COUNT", threshold: 20, windowMinutes: 15 });
    await store(project, many(20, minutesAgo(2), { latency_ms: 900 }));
    expect(await check()).toEqual({ opened: 0, resolved: 0 });
    await store(project, many(1, minutesAgo(2), { latency_ms: 5000 }));
    expect(await check()).toEqual({ opened: 2, resolved: 0 });
  });

  it(`does not judge a rate by fewer than ${MIN_SAMPLE} events`, async () => {
    await createRule(ana, project, { metric: "ERROR_RATE_PERCENT", threshold: 5, windowMinutes: 5 });
    await store(project, many(MIN_SAMPLE - 1, minutesAgo(1), { status_code: 500 }));
    expect(await check()).toEqual({ opened: 0, resolved: 0 });
    await store(project, many(1, minutesAgo(1)));
    expect(await check()).toEqual({ opened: 1, resolved: 0 });
  });

  it("opens one incident when two servers check at the same moment", async () => {
    await createRule(ana, project, { metric: "EVENT_COUNT", threshold: 1, windowMinutes: 5 });
    await store(project, many(5, minutesAgo(1)));
    const results = await Promise.all(Array.from({ length: 6 }, () => check()));
    expect(results.reduce((n, r) => n + r.opened, 0)).toBe(1);
    expect(await incidents()).toHaveLength(1);
  });

  it("catches the simulated spike with the thresholds the demo uses", async () => {
    await createRule(ana, project, { metric: "ERROR_RATE_PERCENT", threshold: 5, windowMinutes: 5 });
    await createRule(ana, project, { metric: "P99_LATENCY_MS", threshold: 2000, windowMinutes: 5 });
    await store(project, generateSpike({ now: new Date() }).map(toRow));
    expect(await check()).toEqual({ opened: 2, resolved: 0 });
  });

  it("looks only at the projects it was asked about, or at all of them", async () => {
    const other = await createProject(ben);
    await createRule(ben, other, { metric: "EVENT_COUNT", threshold: 0, windowMinutes: 5 });
    await store(other, many(1, minutesAgo(1)));
    expect(await check()).toEqual({ opened: 0, resolved: 0 });
    expect((await evaluateAlerts("all")).opened).toBeGreaterThanOrEqual(1);
    expect((await loadAlerts(ben, other)).incidents).toHaveLength(1);
  });
});

describe("rules", () => {
  it("closes the incident of a paused rule and leaves it quiet", async () => {
    await createRule(ana, project, { metric: "EVENT_COUNT", threshold: 0, windowMinutes: 5 });
    await store(project, many(1, minutesAgo(1)));
    await check();
    const [rule] = (await loadAlerts(ana, project)).rules;
    expect(await setRuleActive(ana, rule!.id, false)).toBe(project);
    expect(await check()).toEqual({ opened: 0, resolved: 1 });
    expect(await check()).toEqual({ opened: 0, resolved: 0 });
  });

  it("belongs to its owner", async () => {
    await createRule(ana, project, { metric: "EVENT_COUNT", threshold: 0, windowMinutes: 5 });
    const [rule] = (await loadAlerts(ana, project)).rules;
    await expect(createRule(ben, project, { metric: "EVENT_COUNT", threshold: 0, windowMinutes: 5 })).rejects.toMatchObject({ status: 404 });
    expect(await setRuleActive(ben, rule!.id, false)).toBeUndefined();
    await deleteRule(ben, rule!.id);
    expect(await asServer((tx) => tx.select().from(alertRules).where(eq(alertRules.id, rule!.id)))).toMatchObject([{ isActive: true }]);
    expect(await loadAlerts(ben, project)).toEqual({ rules: [], incidents: [] });
  });

  it("stops at ten per project", async () => {
    for (let i = 0; i < 10; i += 1) await createRule(ana, project, { metric: "EVENT_COUNT", threshold: i, windowMinutes: 5 });
    await expect(createRule(ana, project, { metric: "EVENT_COUNT", threshold: 99, windowMinutes: 5 })).rejects.toMatchObject({ code: "LIMIT" });
  });

  it("is named after what it checks", () => {
    expect(ruleName("ERROR_RATE_PERCENT", 5, 5)).toBe("Error rate (5xx) above 5% over 5 minutes");
    expect(ruleName("P99_LATENCY_MS", 1500, 60)).toBe("P99 latency above 1,500 ms over 1 hour");
    expect(formatValue("EVENT_COUNT", 12_000)).toBe("12,000");
  });
});
