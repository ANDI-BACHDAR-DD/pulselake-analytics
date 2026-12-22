import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageTitle, Section } from "@/components/dashboard/section";
import { CleanupButton, RetentionForm } from "@/components/dashboard/storage-forms";
import { Cell, Table } from "@/components/dashboard/table";
import { requireMember } from "@/lib/auth";
import { STORAGE_LIMIT_BYTES } from "@/lib/ingest/limits";
import { currentProject } from "@/lib/projects";
import { indexSavings, loadStorage, type RetentionDays } from "@/lib/storage";
import { formatBytes, formatMonth, formatNumber, formatPercent, formatUtc, plural } from "@/lib/utils";

export const metadata: Metadata = { title: "Storage" };

export default async function StoragePage() {
  const { user } = await requireMember("/dashboard/storage");
  const { current } = await currentProject(user.id);
  if (!current) redirect("/dashboard/projects");
  const { partitions, older, runs } = await loadStorage(user.id, current.id);
  const savings = indexSavings(partitions);
  const total = partitions.reduce((sum, p) => sum + p.totalBytes, 0);
  const numbers = [
    { label: "Your events", value: formatNumber(partitions.reduce((sum, p) => sum + p.projectRows, 0)) },
    { label: "Whole event store", value: formatBytes(total) },
    { label: "Of its limit", value: formatPercent((100 * total) / STORAGE_LIMIT_BYTES) },
    { label: "Index space saved", value: savings.saved > 0 ? `${formatBytes(savings.saved)} (${Math.round(savings.percent)}%)` : "None yet" },
  ];
  return (
    <div className="space-y-12">
      <PageTitle title="Storage" intro="PostgreSQL keeps each month of events in its own partition. When a month is older than any project needs, it is dropped whole, which takes no longer for a million rows than for one." />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {numbers.map((n) => (
          <div key={n.label}><dt className="text-sm text-muted">{n.label}</dt><dd className="num font-display text-2xl font-bold">{n.value}</dd></div>
        ))}
      </dl>

      <Section id="partitions" title="Partitions" intro="Shared by all projects on this deployment. The last column is what an ordinary B-tree index on the same two columns would take.">
        <Table head={["Partition", "Covers", "Your events", "All events", "Table and indexes", "BRIN index", "B-tree estimate"]} right={2}>
          {partitions.map((p) => (
            <tr key={p.name}>
              <Cell code>{p.name}</Cell>
              <Cell>{p.start ? formatMonth(p.start) : "Anything outside the months"}</Cell>
              <Cell right>{formatNumber(p.projectRows)}</Cell>
              <Cell right>{formatNumber(p.totalRows)}</Cell>
              <Cell right>{formatBytes(p.totalBytes)}</Cell>
              <Cell right>{formatBytes(p.brinBytes)}</Cell>
              <Cell right>{p.btreeEstimateBytes ? formatBytes(p.btreeEstimateBytes) : "Empty"}</Cell>
            </tr>
          ))}
        </Table>
      </Section>

      <div className="grid gap-12 lg:grid-cols-2">
        <Section id="retention" title="Retention" intro="How long this project keeps its events. Older ones are removed by the next cleanup.">
          <RetentionForm key={current.retentionDays} projectId={current.id} current={current.retentionDays as RetentionDays} older={older} />
        </Section>
        <Section id="cleanup" title="Cleanup" intro="Runs every day at 03:17 UTC and covers every project, each by its own setting.">
          <p className="num mb-4">{older[current.retentionDays as RetentionDays] > 0 ? `The next cleanup removes ${plural(older[current.retentionDays as RetentionDays], "expired event")} of yours.` : "None of your events have expired."}</p>
          <CleanupButton />
        </Section>
      </div>

      <Section id="runs" title="Past cleanups" intro="Totals for all projects together.">
        {runs.length === 0 ? <p className="text-muted">No cleanup has run yet.</p> : (
          <Table head={["Ran at (UTC)", "Partitions dropped", "Events in them", "Events deleted", "Reclaimed"]} right={2}>
            {runs.map((r) => (
              <tr key={r.id}>
                <Cell>{formatUtc(r.ranAt)}</Cell>
                <Cell code={r.droppedPartitions.length > 0}>{r.droppedPartitions.join(", ") || "None"}</Cell>
                <Cell right>{formatNumber(r.droppedRows)}</Cell>
                <Cell right>{formatNumber(r.deletedRows)}</Cell>
                <Cell right>{formatBytes(r.reclaimedBytes)}</Cell>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
