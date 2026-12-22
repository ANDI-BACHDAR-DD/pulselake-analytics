"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { METRICS, WINDOWS } from "@/lib/alerts/describe";
import { evaluateAlerts } from "@/lib/alerts/evaluate";
import { createRule, deleteRule, setRuleActive } from "@/lib/alerts/rules";
import { requireMember } from "@/lib/auth";
import { isDemoRule } from "@/lib/demo/data";
import { explain } from "@/lib/explain";
import { fieldErrors, type FormState } from "@/lib/form";

const newRule = z.object({
  projectId: z.uuid(),
  metric: z.enum(["ERROR_RATE_PERCENT", "P99_LATENCY_MS", "EVENT_COUNT"]),
  threshold: z.string().trim().min(1, "Enter a number.").transform(Number).pipe(z.number("Enter a number.").min(0, "Use 0 or more.")),
  windowMinutes: z.coerce.number().pipe(z.union(WINDOWS.map((w) => z.literal(w)), "Choose a period from the list.")),
}).superRefine(({ metric, threshold }, ctx) => {
  const { max, unit } = METRICS[metric];
  if (threshold > max) ctx.addIssue({ code: "custom", path: ["threshold"], message: `Use at most ${max.toLocaleString("en-US")}${unit}.` });
});

export async function createRuleAction(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireMember("/dashboard/alerts");
  const parsed = newRule.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { projectId, ...rule } = parsed.data;
  try {
    // Two decimals are plenty, and keep the rule's name readable.
    await createRule(user.id, projectId, { ...rule, threshold: Math.round(rule.threshold * 100) / 100 });
    const { opened } = await evaluateAlerts({ projectIds: [projectId] });
    revalidatePath("/dashboard", "layout");
    return { success: opened > 0 ? "Rule created, and it is firing right now." : "Rule created. It is checked whenever events arrive." };
  } catch (error) {
    return { error: explain("createRule", error) };
  }
}

/** The seeded rules stay for the next visitor. Rules someone added to the demo can go. */
const locked = (isDemo: boolean, id: string) => isDemo && isDemoRule(id);

export async function toggleRuleAction(id: string, isActive: boolean): Promise<void> {
  const { user } = await requireMember("/dashboard/alerts");
  const rule = z.uuid().parse(id);
  if (locked(user.isDemo, rule)) return;
  const projectId = await setRuleActive(user.id, rule, isActive === true);
  // A paused rule closes its open incident, and a resumed one is checked at once.
  if (projectId) await evaluateAlerts({ projectIds: [projectId] });
  revalidatePath("/dashboard", "layout");
}

export async function deleteRuleAction(id: string): Promise<void> {
  const { user } = await requireMember("/dashboard/alerts");
  const rule = z.uuid().parse(id);
  if (locked(user.isDemo, rule)) return;
  await deleteRule(user.id, rule);
  revalidatePath("/dashboard", "layout");
}
