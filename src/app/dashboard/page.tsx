import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DemoButton } from "@/components/auth-forms";
import { DepthChart } from "@/components/depth-chart";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/ui/submit-button";
import { requireMember } from "@/lib/auth";
import { loadOverview } from "@/lib/overview";
import { formatBytes, formatMonth, formatMs, formatNumber, formatPercent, formatUtc } from "@/lib/utils";
import { logout } from "../auth/actions";

export const metadata: Metadata = { title: "Workspace" };

export default async function DashboardPage() {
  const { user, profile } = await requireMember();
  const overview = await loadOverview(user.id);
  return (
    <>
      <header className="border-b bg-paper">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
          <Logo href="/dashboard" />
          <div className="flex items-center gap-4 text-sm">
            <span className="hidden text-muted sm:inline">{profile.fullName}</span>
            <form action={logout}><SubmitButton pendingText="Logging out" variant="outline" size="sm">Log out</SubmitButton></form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
        {overview ? <Workspace {...overview} /> : <NoProject />}
      </main>
    </>
  );
}

const NoProject = () => (
  <div className="max-w-[60ch] py-12">
    <h1 className="text-3xl font-bold tracking-tight">You have no project yet</h1>
    <p className="mt-3 text-lg text-muted">Creating projects and API keys is the next part of PulseLake to be built. Until then, the demo workspace shows a week of real-looking telemetry.</p>
    <div className="mt-6"><DemoButton /></div>
  </div>
);

function Workspace({ project, totals, buckets, partitions, queries, latest }: NonNullable<Awaited<ReturnType<typeof loadOverview>>>) {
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
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5">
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

      <Section id="queries" title="Saved queries" intro="Written for this data. They will run here once SQL Studio is built.">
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
      </Section>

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
    </div>
  );
}

const Section = ({ id, title, intro, children }: { id: string; title: string; intro: string; children: ReactNode }) => (
  <section aria-labelledby={id}>
    <h2 id={id} className="text-2xl font-bold tracking-tight">{title}</h2>
    <p className="mt-1 mb-4 max-w-[75ch] text-muted">{intro}</p>
    {children}
  </section>
);

/** `right` is the first column that holds numbers; those are right-aligned so digits line up. */
const Table = ({ head, right, children }: { head: string[]; right: number; children: ReactNode }) => (
  <div tabIndex={0} role="region" aria-label={`${head[0]} table`} className="overflow-x-auto rounded-lg border bg-paper">
    <table className="w-full text-sm">
      <thead><tr className="border-b">{head.map((h, i) => <th key={h} scope="col" className={`px-4 py-2.5 font-semibold whitespace-nowrap ${i >= right ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
      <tbody className="divide-y">{children}</tbody>
    </table>
  </div>
);
const Cell = ({ children, right, code }: { children: ReactNode; right?: boolean; code?: boolean }) => (
  <td className={`px-4 py-2 whitespace-nowrap ${right ? "text-right" : ""} ${code ? "font-code text-[0.92em]" : ""}`}>{children}</td>
);
