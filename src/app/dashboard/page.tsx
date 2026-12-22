import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ImportDialog } from "@/components/dashboard/import-dialog";
import { SpikeButton } from "@/components/dashboard/spike-button";
import { Cell, Table } from "@/components/dashboard/table";
import { DepthChart } from "@/components/depth-chart";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/auth";
import { loadOverview } from "@/lib/overview";
import { currentProject, type Project } from "@/lib/projects";
import { formatBytes, formatMonth, formatMs, formatNumber, formatPercent, formatUtc } from "@/lib/utils";

export const metadata: Metadata = { title: "Workspace" };

export default async function DashboardPage() {
  const { user } = await requireMember();
  const { current } = await currentProject(user.id);
  if (!current) return <NoProject />;
  return <Workspace project={current} {...await loadOverview(user.id, current.id)} />;
}

const NoProject = () => (
  <div className="max-w-[60ch] py-8">
    <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Start with a project</h1>
    <p className="mt-3 text-lg text-muted">A project holds the events of one application. Create one, then send events with an API key or import a file.</p>
    <Button asChild className="mt-6"><Link href="/dashboard/projects">Create a project</Link></Button>
  </div>
);

function Workspace({ project, totals, buckets, partitions, queries, latest }: { project: Project } & Awaited<ReturnType<typeof loadOverview>>) {
  const numbers = [
    { label: "Events", value: formatNumber(totals.events) },
    { label: "Error rate (5xx)", value: formatPercent(totals.errorRate) },
    { label: "P50 latency", value: formatMs(totals.p50) },
    { label: "P95 latency", value: formatMs(totals.p95) },
    { label: "P99 latency", value: formatMs(totals.p99) },
  ];
  return (
    <div className="space-y-12">
      <section aria-labelledby="project">
        <h1 id="project" className="text-3xl font-bold tracking-tight sm:text-4xl">{project.name}</h1>
        <p className="mt-2 text-muted">Last 7 days. Events are kept for {project.retentionDays} days. All times are UTC.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <SpikeButton projectId={project.id} />
          <ImportDialog projectId={project.id} retentionDays={project.retentionDays} />
        </div>
      </section>
      {totals.events === 0 ? <NoEvents /> : <>
      <section aria-label="Key figures">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5">
          {numbers.map((n) => (
            <div key={n.label}>
              <dt className="text-sm text-muted">{n.label}</dt>
              <dd className="num font-display text-2xl font-bold sm:text-3xl">{n.value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-8 overflow-hidden rounded-lg border bg-paper pb-4">
          <DepthChart buckets={buckets} label="Latency over the last 7 days, drawn as depth" />
        </div>
      </section>

      <Section id="partitions" title="Storage by month" intro="PostgreSQL keeps each month in its own partition. The last column is what an ordinary B-tree index on the same columns would take.">
        <Table head={["Partition", "Covers", "Events", "Table and indexes", "BRIN index", "B-tree estimate"]} right={2}>
          {partitions.map((p) => (
            <tr key={p.name}>
              <Cell code>{p.name}</Cell>
              <Cell>{p.start ? formatMonth(p.start) : "Anything outside the months"}</Cell>
              <Cell right>{formatNumber(p.projectRows)}</Cell>
              <Cell right>{formatBytes(p.totalBytes)}</Cell>
              <Cell right>{formatBytes(p.brinBytes)}</Cell>
              <Cell right>{p.btreeEstimateBytes ? formatBytes(p.btreeEstimateBytes) : "Empty"}</Cell>
            </tr>
          ))}
        </Table>
      </Section>

      {queries.length > 0 && <Section id="queries" title="Saved queries" intro="Written for this data. They will run here once SQL Studio is built.">
        <ul className="divide-y rounded-lg border bg-paper">
          {queries.map((q) => (
            <li key={q.id}>
              <details className="group">
                <summary className="px-4 py-3 font-medium marker:text-muted hover:bg-mist sm:px-5">{q.title}</summary>
                <pre tabIndex={0} className="overflow-x-auto border-t bg-deep px-4 py-4 font-code text-sm leading-relaxed text-white sm:px-5"><code>{q.sqlQuery}</code></pre>
              </details>
            </li>
          ))}
        </ul>
      </Section>}

      <Section id="latest" title="Latest events" intro={`The ${latest.length} most recent events.`}>
        <Table head={["Time", "Event", "Endpoint", "Status", "Latency"]} right={3}>
          {latest.map((e) => (
            <tr key={e.id}>
              <Cell><time dateTime={e.occurredAt.toISOString()}>{formatUtc(e.occurredAt)}</time></Cell>
              <Cell>{e.eventName}</Cell>
              <Cell code>{e.endpoint}</Cell>
              <Cell right><span className={e.statusCode >= 500 ? "font-semibold text-buoy" : ""}>{e.statusCode}</span></Cell>
              <Cell right>{formatMs(e.latencyMs)}</Cell>
            </tr>
          ))}
        </Table>
      </Section>
      </>}
    </div>
  );
}

const NoEvents = () => (
  <div className="max-w-[60ch] rounded-lg border bg-paper p-6">
    <h2 className="text-xl font-bold">No events in the last 7 days</h2>
    <p className="mt-2 text-muted">Simulate a traffic spike or import a file with the buttons above, or <Link href="/dashboard/projects" className="font-medium text-ink underline underline-offset-4">create an API key</Link> and send your own.</p>
  </div>
);

const Section = ({ id, title, intro, children }: { id: string; title: string; intro: string; children: ReactNode }) => (
  <section aria-labelledby={id}>
    <h2 id={id} className="text-2xl font-bold tracking-tight">{title}</h2>
    <p className="mt-1 mb-4 max-w-[75ch] text-muted">{intro}</p>
    {children}
  </section>
);
