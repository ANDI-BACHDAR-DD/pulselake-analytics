import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServer, asUser } from "@/lib/db/client";
import { profiles, projects, savedQueries } from "@/lib/db/schema";
import { DEMO_PROJECT, PRESET_QUERIES } from "@/lib/demo/data";
import { seedDemo } from "@/lib/demo/seed";
import { loadAlerts } from "@/lib/alerts/rules";
import { loadOverview } from "@/lib/overview";
import { loadPartitions } from "@/lib/storage";
import { FAILING_PROVIDER, generateTraffic } from "@/lib/telemetry/generate";
import { percentile } from "@/lib/telemetry/percentile";
import { admin, failsWith, signUp } from "./support/fixtures";

let demo: string;
beforeAll(async () => {
  demo = (await signUp("Demo")).id;
  await admin`update auth.users set raw_app_meta_data = '{"demo": true, "app": "pulselake"}' where id = ${demo}`;
  await seedDemo({ ownerId: demo });
});
afterAll(() => admin.end());

describe("demo workspace", () => {
  it("matches what the generator produced, percentiles included", async () => {
    const overview = await loadOverview(demo, DEMO_PROJECT.id, "7d");
    expect(overview.queries.map((q) => q.title)).toEqual(PRESET_QUERIES.map((q) => q.title));
    // Events keep ageing out of the 7-day window while the test runs, so at most a few are missing.
    expect(overview.totals.events).toBeGreaterThan(2_480);
    const latencies = generateTraffic({ now: new Date() }).events.map((e) => e.latencyMs);
    expect(Math.abs(overview.totals.p50 - percentile(latencies, 0.5))).toBeLessThan(5);
    expect(overview.totals.p50).toBeLessThan(overview.totals.p95);
    expect(overview.totals.p95).toBeLessThan(overview.totals.p99);
    expect((await loadPartitions(demo, DEMO_PROJECT.id)).reduce((n, p) => n + p.projectRows, 0)).toBe(2_500);
    expect(overview.slowest[0]?.endpoint).toBe("POST /api/payments");
    expect(overview.slowest.map((e) => e.p95)).toEqual(overview.slowest.map((e) => e.p95).sort((a, b) => b - a));
    expect(overview.buckets).toHaveLength(42);
    expect(overview.buckets.reduce((n, b) => n + b.events, 0)).toBe(overview.totals.events);
  });

  it.each(PRESET_QUERIES.map((q) => [q.title, q.sqlQuery] as const))("preset runs as the user: %s", async (_, query) => {
    const rows = await asUser(demo, async (tx) => {
      await tx.execute(sql`set local search_path = pulselake`);
      return tx.execute(sql.raw(query));
    });
    expect(rows.length).toBeGreaterThan(1);
  });

  it("answers the question the data was built around", async () => {
    const query = PRESET_QUERIES.find((q) => q.title.startsWith("Which payment provider"))!.sqlQuery;
    const rows = await asUser(demo, async (tx) => {
      await tx.execute(sql`set local search_path = pulselake`);
      return tx.execute<{ provider: string }>(sql.raw(query));
    });
    expect(rows[0]?.provider).toBe(FAILING_PROVIDER);
  });

  it("has an incident for the outage, found by the alert engine itself", async () => {
    const { incident } = generateTraffic({ now: new Date() });
    const { rules, incidents } = await loadAlerts(demo, DEMO_PROJECT.id);
    expect(rules).toHaveLength(3);
    expect(incidents.length).toBeGreaterThan(0);
    for (const i of incidents) {
      expect(i.status).toBe("RESOLVED");
      expect(i.triggeredAt.getTime()).toBeGreaterThanOrEqual(incident.start.getTime() - 5_000);
      expect(i.triggeredAt.getTime()).toBeLessThan(incident.end.getTime() + 5_000);
    }
  });

  it("is left alone while fresh, and rebuilt without visitors' changes when old", async () => {
    await asUser(demo, (tx) => tx.insert(savedQueries).values({ projectId: DEMO_PROJECT.id, title: "Visitor's query", sqlQuery: "select 1" }));
    expect(await seedDemo({ ownerId: demo, olderThanHours: 6 })).toBe(false);
    expect((await loadOverview(demo, DEMO_PROJECT.id, "7d")).queries).toHaveLength(6);

    await asServer((tx) => tx.update(profiles).set({ demoSeededAt: new Date(Date.now() - 7 * 3_600_000) }).where(eq(profiles.id, demo)));
    // Two visitors at once share one rebuild.
    const results = await Promise.all([seedDemo({ ownerId: demo, olderThanHours: 6 }), seedDemo({ ownerId: demo, olderThanHours: 6 })]);
    expect(results.sort()).toEqual([false, true]);
    expect((await loadOverview(demo, DEMO_PROJECT.id, "7d")).queries).toHaveLength(5);
    const [count] = await admin`select count(*)::int as n from pulselake.event_logs where project_id = ${DEMO_PROJECT.id}`;
    expect(count?.n).toBe(2_500);
  });

  it("does not touch other people's projects", async () => {
    const other = (await signUp()).id;
    await asServer((tx) => tx.insert(projects).values({ ownerId: other, name: "Mine", slug: "mine" }));
    await seedDemo({ ownerId: demo });
    expect(await asUser(other, (tx) => tx.select().from(projects))).toHaveLength(1);
  });

  it("keeps its password and email, whoever is signed in", async () => {
    expect(await failsWith(admin`update auth.users set encrypted_password = 'changed' where id = ${demo}`)).toBe("P0001");
    expect(await failsWith(admin`update auth.users set email = 'x@example.com' where id = ${demo}`)).toBe("P0001");
    const other = (await signUp()).id;
    await admin`update auth.users set encrypted_password = 'changed' where id = ${other}`;
  });
});
