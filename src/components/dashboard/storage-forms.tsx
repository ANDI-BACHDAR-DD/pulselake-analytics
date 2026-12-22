"use client";

import { LoaderCircle } from "lucide-react";
import { useState, useTransition } from "react";
import { cleanupAction, setRetentionAction } from "@/app/dashboard/storage/actions";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { Field, FormMessage, Select } from "@/components/ui/field";
import { formatBytes, plural } from "@/lib/utils";

type Days = 7 | 30 | 90;

export function RetentionForm({ projectId, current, older }: { projectId: string; current: Days; older: Record<Days, number> }) {
  const [days, setDays] = useState<Days>(current);
  const [error, setError] = useState<string>();
  const [saving, start] = useTransition();
  const save = () => start(async () => setError((await setRetentionAction(projectId, days)).error));
  const losing = days < current ? older[days] : 0;
  const button = <Button type="button" disabled={saving || days === current} {...(losing === 0 && { onClick: save })}>{saving ? "Saving retention" : "Save retention"}</Button>;
  return (
    <div className="max-w-xs space-y-4">
      <Field id="retention-days" label="Keep events for">{(p) => (
        <Select {...p} value={days} onChange={(e) => setDays(Number(e.target.value) as Days)}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></Select>
      )}</Field>
      <FormMessage>{error}</FormMessage>
      {losing > 0
        ? <Confirm trigger={button} title={`Keep events for ${days} days?`} description={`The next cleanup deletes ${plural(losing, "event")} older than that. This cannot be undone.`} action={`Keep ${days} days`} onConfirm={save} />
        : button}
    </div>
  );
}

export function CleanupButton() {
  const [state, setState] = useState<Awaited<ReturnType<typeof cleanupAction>>>();
  const [running, start] = useTransition();
  return (
    <div className="space-y-4">
      <Confirm
        trigger={<Button type="button" variant="outline" disabled={running}>{running && <LoaderCircle className="animate-spin" aria-hidden />}{running ? "Cleaning up" : "Run retention cleanup now"}</Button>}
        title="Run the cleanup now?" description="Events past their project's retention are deleted for good. This is the same job that runs every day." action="Run cleanup"
        onConfirm={() => start(async () => setState(await cleanupAction()))}
      />
      {state && ("error" in state ? <FormMessage>{state.error}</FormMessage> : (
        <FormMessage tone="success">
          {state.result.droppedRows + state.result.deletedRows + state.result.droppedPartitions.length === 0 ? "Done. Nothing had expired."
            : `Done. ${plural(state.result.droppedRows + state.result.deletedRows, "event")} removed, ${plural(state.result.droppedPartitions.length, "partition")} dropped, ${formatBytes(state.result.reclaimedBytes)} reclaimed.`}
        </FormMessage>
      ))}
    </div>
  );
}
