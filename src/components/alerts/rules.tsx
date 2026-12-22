"use client";

import { useActionState, useState, useTransition } from "react";
import { createRuleAction, deleteRuleAction, toggleRuleAction } from "@/app/dashboard/alerts/actions";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { Field, FormMessage, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { METRICS, windowLabel, WINDOWS, type Metric } from "@/lib/alerts/describe";
import type { FormState } from "@/lib/form";

export function NewRuleForm({ projectId }: { projectId: string }) {
  const [state, action] = useActionState<FormState, FormData>(createRuleAction, {});
  // Controlled, because React clears a form after its action, also when the answer is an error.
  const [metric, setMetric] = useState<Metric>("ERROR_RATE_PERCENT");
  const [threshold, setThreshold] = useState("");
  const [minutes, setMinutes] = useState("5");
  const unit = METRICS[metric].unit.trim();
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="projectId" value={projectId} />
      <Field id="metric" label="Tell me when" error={state.fields?.metric}>{(p) => (
        <Select {...p} value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
          {(Object.keys(METRICS) as Metric[]).map((m) => <option key={m} value={m}>{METRICS[m].label}</option>)}
        </Select>
      )}</Field>
      <Field id="threshold" label={`Is above${unit ? ` (${unit})` : ""}`} error={state.fields?.threshold}>{(p) => (
        <Input {...p} type="number" inputMode="decimal" min={0} max={METRICS[metric].max} step="any" value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder={String(METRICS[metric].example)} />
      )}</Field>
      <Field id="windowMinutes" label="Over the last" error={state.fields?.windowMinutes}>{(p) => (
        <Select {...p} value={minutes} onChange={(e) => setMinutes(e.target.value)}>{WINDOWS.map((w) => <option key={w} value={w}>{windowLabel(w)}</option>)}</Select>
      )}</Field>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage tone="success">{state.success}</FormMessage>
      <SubmitButton pendingText="Creating rule">Create rule</SubmitButton>
    </form>
  );
}

export function RuleControls({ id, name, isActive }: { id: string; name: string; isActive: boolean }) {
  const [pending, start] = useTransition();
  return (
    <div className="flex gap-2">
      <Button variant="outline" size="sm" disabled={pending} onClick={() => start(() => toggleRuleAction(id, !isActive))}>{isActive ? "Pause" : "Resume"}<span className="sr-only"> {name}</span></Button>
      <Confirm
        trigger={<Button variant="outline" size="sm" disabled={pending}>Delete<span className="sr-only"> {name}</span></Button>}
        title="Delete this rule?" description={`"${name}" and its incidents are removed. The events stay.`} action="Delete rule" onConfirm={() => start(() => deleteRuleAction(id))}
      />
    </div>
  );
}
