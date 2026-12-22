import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NewRuleForm, RuleControls } from "@/components/alerts/rules";
import { PageTitle, Section } from "@/components/dashboard/section";
import { Cell, Table } from "@/components/dashboard/table";
import { formatValue, MIN_SAMPLE } from "@/lib/alerts/describe";
import { evaluateAlerts } from "@/lib/alerts/evaluate";
import { loadAlerts } from "@/lib/alerts/rules";
import { requireMember } from "@/lib/auth";
import { isDemoRule } from "@/lib/demo/data";
import { currentProject } from "@/lib/projects";
import { formatDuration, formatUtc } from "@/lib/utils";

export const metadata: Metadata = { title: "Alerts" };

export default async function AlertsPage() {
  const { user } = await requireMember("/dashboard/alerts");
  const { current } = await currentProject(user.id);
  if (!current) redirect("/dashboard/projects");
  // An incident ends when its window has passed, which nothing announces. Checking here keeps the page truthful between scheduled runs.
  await evaluateAlerts({ projectIds: [current.id] });
  const { rules, incidents } = await loadAlerts(user.id, current.id);
  const now = new Date();
  const firing = new Set(incidents.filter((i) => i.status === "FIRING").map((i) => i.ruleId));

  return (
    <div className="space-y-12">
      <PageTitle title="Alerts" intro={`Rules are checked whenever events arrive, and every ten minutes. Rates and latency need at least ${MIN_SAMPLE} events in the period, so one failed request at night does not set off an alarm.`} />

      <Section id="incidents" title="Incidents">
        {incidents.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-8 text-muted">No rule has been broken yet. Simulate a traffic spike on the overview to see one fire.</p> : (
          <Table head={["Status", "Rule", "Peak", "Started (UTC)", "Lasted"]}>
            {incidents.map((i) => (
              <tr key={i.id}>
                <Cell><StatusBadge firing={i.status === "FIRING"} /></Cell>
                <Cell>{i.name}</Cell>
                <Cell>{formatValue(i.metric, i.observedValue)}</Cell>
                <Cell><time dateTime={i.triggeredAt.toISOString()}>{formatUtc(i.triggeredAt)}</time></Cell>
                <Cell>{formatDuration((i.resolvedAt ?? now).getTime() - i.triggeredAt.getTime())}{!i.resolvedAt && " so far"}</Cell>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Section id="rules" title="Rules">
          {rules.length === 0 ? <p className="text-muted">No rules yet. Create the first one here.</p> : (
            <ul className="divide-y rounded-lg border bg-paper">
              {rules.map((r) => {
                const fixed = user.isDemo && isDemoRule(r.id);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <div className="min-w-56 flex-1">
                      <p className={`font-medium ${r.isActive ? "" : "text-muted"}`}>{r.name}</p>
                      <p className={`text-sm ${firing.has(r.id) ? "font-semibold text-buoy" : "text-muted"}`}>{!r.isActive ? "Paused" : firing.has(r.id) ? "Firing now" : "Within limits"}</p>
                    </div>
                    {fixed ? <p className="text-sm text-muted">Part of the demo</p> : <RuleControls id={r.id} name={r.name} isActive={r.isActive} />}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section id="new-rule" title="New rule"><NewRuleForm projectId={current.id} /></Section>
      </div>
    </div>
  );
}

const StatusBadge = ({ firing }: { firing: boolean }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${firing ? "bg-buoy text-white" : "bg-action-soft text-action-dark"}`}>
    {firing ? "Firing" : "Resolved"}
  </span>
);
