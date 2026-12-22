import type { Metadata } from "next";
import Link from "next/link";
import { ImportDialog } from "@/components/dashboard/import-dialog";
import { RangePicker, Section } from "@/components/dashboard/section";
import { SpikeButton } from "@/components/dashboard/spike-button";
import { Cell, Table } from "@/components/dashboard/table";
import { Volume } from "@/components/dashboard/volume";
import { DepthChart } from "@/components/depth-chart";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/auth";
import { logsHref } from "@/lib/logs-filter";
import { loadOverview } from "@/lib/overview";
import { currentProject, type Project } from "@/lib/projects";
import { parseRange, RANGES, type RangeKey } from "@/lib/ranges";
import { indexSavings, loadPartitions } from "@/lib/storage";
import { formatBytes, formatMs, formatNumber, formatPercent, formatUtc } from "@/lib/utils";

export const metadata: Metadata = { title: "Workspace" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string | string[] }> }) {
  const { user } = await requireMember();
  const { current } = await currentProject(user.id);
  if (!current) return <NoProject />;
  const range = parseRange((await searchParams).range);
  const [overview, partitions] = await Promise.all([loadOverview(user.id, current.id, range), loadPartitions(user.id, current.id)]);
  return <Workspace project={current} range={range} savings={indexSavings(partitions)} {...overview} />;
}

const NoProject = () => (
  <div className="max-w-[60ch] py-8">
    <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Start with a project</h1>
    <p className="mt-3 text-lg text-muted">A project holds the events of one application. Create one, then send events with an API key or import a file.</p>
    <Button asChild className="mt-6"><Link href="/dashboard/projects">Create a project</Link></Button>
  </div>
);

type Props = { project: Project; range: RangeKey; savings: ReturnType<typeof indexSavings> } & Awaited<ReturnType<typeof loadOverview>>;

function Workspace({ project, range, savings, totals, buckets, slowest, queries, latest }: Props) {
  const numbers = [
    { label: "Events", value: formatNumber(totals.events) },
    { label: "Error rate (5xx)", value: formatPercent(totals.errorRate) },
    { label: "P50 latency", value: formatMs(totals.p50) },
    { label: "P95 latency", value: formatMs(totals.p95) },
    { label: "P99 latency", value: formatMs(totals.p99) },
    { label: "Index space saved", value: savings.saved > 0 ? formatBytes(savings.saved) : "None yet" },
  ];
  const period = RANGES[range].label.toLowerCase();
  return (
    <div className="space-y-12">
      <section aria-labelledby="project">
        <h1 id="project" className="text-3xl font-bold tracking-tight sm:text-4xl">{project.name}</h1>
        <p className="mt-2 text-muted">Events are kept for {project.retentionDays} days. All times are UTC.</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <SpikeButton projectId={project.id} />
          <ImportDialog projectId={project.id} retentionDays={project.retentionDays} />
          <div className="sm:ml-auto"><RangePicker current={range} /></div>
        </div>
      </section>

      {totals.events === 0 ? <NoEvents period={period} /> : <>
        <section aria-label={`Key figures, ${period}`}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
            {numbers.map((n) => (
              <div key={n.label}>
                <dt className="text-sm text-muted">{n.label}</dt>
                <dd className="num font-display text-2xl font-bold">{n.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <Section id="latency" title="Latency" intro="Drawn as depth: the slower a request, the deeper it lies.">
          <div className="overflow-hidden rounded-lg border bg-paper pb-4"><DepthChart buckets={buckets} label={`Latency, ${period}, drawn as depth`} /></div>
        </Section>

        <Section id="volume" title="Requests by outcome">
          <div className="rounded-lg border bg-paper pb-4">
            <Volume points={buckets.map((b) => ({ at: b.start.getTime(), succeeded: b.events - b.errors - b.refused, refused: b.refused, failed: b.errors }))} />
          </div>
        </Section>

        {slowest.length > 0 && <Section id="slowest" title="Slowest endpoints" intro="By P95 latency. Select one to see its requests.">
          <Table head={["Endpoint", "Requests", "Failed", "P50", "P95", "P99"]} right={1}>
            {slowest.map((e) => (
              <tr key={e.endpoint}>
                <Cell code><Link href={logsHref({ period: range, q: e.endpoint })} className="underline underline-offset-4 hover:text-action">{e.endpoint}</Link></Cell>
                <Cell right>{formatNumber(e.events)}</Cell>
                <Cell right><span className={e.errorRate > 2 ? "font-semibold text-buoy" : ""}>{formatPercent(e.errorRate)}</span></Cell>
                <Cell right>{formatMs(e.p50)}</Cell>
                <Cell right>{formatMs(e.p95)}</Cell>
                <Cell right>{formatMs(e.p99)}</Cell>
              </tr>
            ))}
          </Table>
        </Section>}

        <Section id="latest" title="Latest events" intro={<Link href="/dashboard/logs" className="font-medium text-ink underline underline-offset-4">Search all events</Link>}>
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

      {queries.length > 0 && <Section id="queries" title="Saved queries" intro="Open one to see its answer in SQL Studio, and change it from there.">
        <ul className="divide-y rounded-lg border bg-paper">
          {queries.map((q) => <li key={q.id}><Link href={`/dashboard/sql?query=${q.id}`} prefetch={false} className="block px-4 py-3 font-medium hover:bg-mist sm:px-5">{q.title}</Link></li>)}
        </ul>
      </Section>}
    </div>
  );
}

const NoEvents = ({ period }: { period: string }) => (
  <div className="max-w-[60ch] rounded-lg border bg-paper p-6">
    <h2 className="text-xl font-bold">No events in the {period}</h2>
    <p className="mt-2 text-muted">Choose a longer period, simulate a traffic spike, or import a file with the buttons above. To send your own, <Link href="/dashboard/projects" className="font-medium text-ink underline underline-offset-4">create an API key</Link>.</p>
  </div>
);
