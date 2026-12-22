import "server-only";
import { asc, count, desc, eq } from "drizzle-orm";
import { asUser } from "@/lib/db/client";
import { alertIncidents, alertRules } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { requireProject } from "@/lib/projects";
import { ruleName, type Metric } from "./describe";

const MAX_RULES = 10;

export const loadAlerts = (userId: string, projectId: string) =>
  asUser(userId, async (tx) => ({
    rules: await tx.select().from(alertRules).where(eq(alertRules.projectId, projectId)).orderBy(asc(alertRules.createdAt)),
    incidents: await tx.select({
      id: alertIncidents.id, status: alertIncidents.status, observedValue: alertIncidents.observedValue, triggeredAt: alertIncidents.triggeredAt, resolvedAt: alertIncidents.resolvedAt,
      ruleId: alertIncidents.ruleId, name: alertRules.name, metric: alertRules.metric, windowMinutes: alertRules.windowMinutes,
    }).from(alertIncidents).innerJoin(alertRules, eq(alertRules.id, alertIncidents.ruleId))
      // FIRING comes first in the enum, so open incidents are always on top.
      .where(eq(alertIncidents.projectId, projectId)).orderBy(asc(alertIncidents.status), desc(alertIncidents.triggeredAt)).limit(30),
  }));

export const createRule = (userId: string, projectId: string, rule: { metric: Metric; threshold: number; windowMinutes: number }) =>
  asUser(userId, async (tx) => {
    await requireProject(tx, projectId);
    const existing = await tx.select({ n: count() }).from(alertRules).where(eq(alertRules.projectId, projectId));
    if ((existing[0]?.n ?? 0) >= MAX_RULES) throw new AppError(409, "LIMIT", `A project can have ${MAX_RULES} rules. Delete one first.`);
    await tx.insert(alertRules).values({ projectId, ...rule, name: ruleName(rule.metric, rule.threshold, rule.windowMinutes) });
  });

/** Returns the rule's project, or undefined when it is not this person's rule. */
export const setRuleActive = (userId: string, id: string, isActive: boolean) =>
  asUser(userId, async (tx) => (await tx.update(alertRules).set({ isActive }).where(eq(alertRules.id, id)).returning({ projectId: alertRules.projectId }))[0]?.projectId);

export const deleteRule = (userId: string, id: string) => asUser(userId, (tx) => tx.delete(alertRules).where(eq(alertRules.id, id)));
