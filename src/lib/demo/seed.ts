import "server-only";
import { eq, sql } from "drizzle-orm";
import { ruleName } from "@/lib/alerts/describe";
import { evaluateIn } from "@/lib/alerts/evaluate";
import { asServer } from "@/lib/db/client";
import { alertRules, profiles, projects, savedQueries } from "@/lib/db/schema";
import { insertEvents, toRow } from "@/lib/events";
import { generateTraffic } from "@/lib/telemetry/generate";
import { DEMO_OWNER, DEMO_PROJECT, DEMO_RULES, PRESET_QUERIES } from "./data";

const MINUTE = 60_000;

/**
 * Rebuilds the demo workspace in one transaction: the project, 2,500 events from the past 7 days, the preset
 * queries and the alert rules with their history. Anything visitors added is removed. With `olderThanHours` it only runs when the last build is older than
 * that; the row lock makes visitors who arrive together share one rebuild. Returns whether it rebuilt.
 */
export async function seedDemo({ ownerId, olderThanHours, now = new Date() }: { ownerId: string; olderThanHours?: number; now?: Date }): Promise<boolean> {
  return asServer(async (tx) => {
    const [profile] = await tx.select().from(profiles).where(eq(profiles.id, ownerId)).for("update");
    if (!profile) throw new Error("The demo profile does not exist yet");
    if (olderThanHours && profile.demoSeededAt && now.getTime() - profile.demoSeededAt.getTime() < olderThanHours * 3_600_000) return false;

    // New months get their partition here too, so the demo keeps working even if the scheduled job has not run.
    await tx.execute(sql`select pulselake_private.ensure_partitions(2)`);
    // Keys, queries and alerts go with their project (on delete cascade), its events through a trigger.
    await tx.delete(projects).where(eq(projects.ownerId, ownerId));
    await tx.insert(projects).values({ ...DEMO_PROJECT, ownerId });
    const { events, incident } = generateTraffic({ now });
    await insertEvents(tx, [{ projectId: DEMO_PROJECT.id, rows: events.map(toRow) }]);
    // Spaced a second apart, so they are listed in this order.
    await tx.insert(savedQueries).values(PRESET_QUERIES.map((q, i) => ({ ...q, projectId: DEMO_PROJECT.id, createdAt: new Date(now.getTime() + i * 1000) })));
    // The incident history is not written by hand: the alert engine runs over the outage as it would have at the time.
    await tx.insert(alertRules).values(DEMO_RULES.map((r, i) => ({ ...r, projectId: DEMO_PROJECT.id, name: ruleName(r.metric, r.threshold, r.windowMinutes), createdAt: new Date(now.getTime() + i * 1000) })));
    for (let at = incident.start.getTime(); at <= incident.end.getTime() + 90 * MINUTE; at += 10 * MINUTE) await evaluateIn(tx, { projectIds: [DEMO_PROJECT.id] }, new Date(at));
    await tx.update(profiles).set({ demoSeededAt: now, fullName: DEMO_OWNER }).where(eq(profiles.id, ownerId));
    return true;
  });
}
