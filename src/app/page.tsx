import Link from "next/link";
import { DemoButton } from "@/components/auth-forms";
import { DepthChart } from "@/components/depth-chart";
import { Logo } from "@/components/logo";
import { generateTraffic } from "@/lib/telemetry/generate";
import { bucketLatency } from "@/lib/telemetry/percentile";

// The same generator that fills the demo workspace, at a fixed moment, so this page can stay static.
const now = new Date("2026-12-22T09:00:00Z");
const HOUR = 3_600_000;
const buckets = bucketLatency(generateTraffic({ now }).events, new Date(now.getTime() - 168 * HOUR), 4 * HOUR, 42);

const facts = [
  { title: "One partition per month", body: "Events land in the PostgreSQL partition for their month. A question about last week reads last week's partition and skips the rest." },
  { title: "An index that stays small", body: "Events arrive in time order, so a BRIN index only needs to remember the range each block covers, not every row." },
  { title: "Old data leaves at once", body: "When a month passes the longest retention, its partition is dropped whole. There are no million-row deletes to clean up after." },
  { title: "Projects cannot see each other", body: "Row-level security filters every query inside the database, including the ones that forget to ask for a project." },
];

export default function LandingPage() {
  return (
    <main>
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <Link href="/login" className="font-medium underline-offset-4 hover:underline">Log in</Link>
      </header>

      <section className="mx-auto max-w-6xl px-5 pt-12 pb-12 sm:px-8 sm:pt-20 sm:pb-16">
        <h1 className="max-w-[15ch] text-5xl leading-[1.02] font-extrabold tracking-tight sm:text-7xl">See how deep your latency goes.</h1>
        <p className="mt-6 max-w-[56ch] text-lg text-muted sm:text-xl">PulseLake keeps your API events in time-partitioned PostgreSQL and shows what averages hide: the slowest requests, when they happened, and which service was behind them.</p>
        <div className="mt-8"><DemoButton size="lg" /></div>
      </section>

      <section aria-labelledby="chart-title" className="bg-paper pb-6">
        <DepthChart buckets={buckets} height={340} label="Seven days of latency from the demo shop, drawn as depth" legendClass="mx-auto max-w-6xl px-5 sm:px-8" />
        <h2 id="chart-title" className="mx-auto mt-6 max-w-6xl px-5 text-lg font-semibold sm:px-8">A week at the demo shop. The trench is a payment provider timing out for 45 minutes.</h2>
      </section>

      <section aria-labelledby="how-title" className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
        <h2 id="how-title" className="text-3xl font-bold tracking-tight sm:text-4xl">What is under the surface</h2>
        <dl className="mt-10 grid gap-x-14 gap-y-9 sm:grid-cols-2">
          {facts.map((f) => (
            <div key={f.title}>
              <dt className="font-display text-xl font-bold">{f.title}</dt>
              <dd className="mt-1.5 max-w-[52ch] text-muted">{f.body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <footer className="border-t">
        <p className="mx-auto max-w-6xl px-5 py-6 text-sm text-muted sm:px-8">Built by <a className="underline underline-offset-4" href="https://andi-bachdar-dd.vercel.app">Andi Bachdar DD</a>. The shop, its customers and its payment providers are fictional.</p>
      </footer>
    </main>
  );
}
