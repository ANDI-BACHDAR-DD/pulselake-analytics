"use client";

import { Zap } from "lucide-react";
import { useActionState } from "react";
import { simulateSpike, type SpikeState } from "@/app/dashboard/actions";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatMs, formatNumber, formatPercent } from "@/lib/utils";

export function SpikeButton({ projectId }: { projectId: string }) {
  const [state, action] = useActionState<SpikeState, FormData>(simulateSpike, {});
  return (
    <>
      <form action={action}>
        <input type="hidden" name="projectId" value={projectId} />
        <SubmitButton pendingText="Sending 500 events"><Zap aria-hidden />Simulate traffic spike (500 events)</SubmitButton>
      </form>
      <div role="status" className="order-last basis-full empty:hidden">
        {state.error && <p className="rounded-md bg-buoy-soft px-4 py-3 text-buoy">{state.error}</p>}
        {state.result && (
          <p className="num rounded-md bg-action-soft px-4 py-3 text-action-dark">
            <strong>{formatNumber(state.result.stored)} events stored in {formatMs(state.result.ms)}.</strong> In the last 5 minutes, P99 latency is {formatMs(state.result.p99)} and {formatPercent(state.result.errorRate)} of requests failed. The incident is at the right edge of the chart.
          </p>
        )}
      </div>
    </>
  );
}
