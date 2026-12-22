import { timeTicks } from "@/lib/sql/chart";
import type { LatencyBucket } from "@/lib/telemetry/percentile";
import { formatMs, formatNumber, formatPercent, formatUtc } from "@/lib/utils";
import { ChartReader } from "./chart-reader";

const WIDTH = 1200;
const TICKS = [100, 500, 1_000, 2_000, 4_000];
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/**
 * Latency drawn as depth: the surface is 0 ms, and the slower a request, the deeper it lies. P50, P95 and P99 are three
 * layers of water. The scale is a square root, because half the requests are within 100 ms and an outage is 50 times
 * that. Red marks above the surface are periods where more than 2% of requests failed.
 */
export function DepthChart({ buckets, height = 300, label, legendClass = "px-4" }: { buckets: readonly LatencyBucket[]; height?: number; label: string; legendClass?: string }) {
  const deepest = Math.max(1_000, ...buckets.map((b) => b.p99));
  const surface = 26;
  const floor = height - 34;
  const x = (i: number) => (buckets.length < 2 ? 0 : (i / (buckets.length - 1)) * WIDTH);
  const y = (ms: number) => surface + Math.sqrt(ms / (deepest * 1.05)) * (floor - surface);
  // A period without events has no latency, which is not the same as 0 ms. The water stops there and starts again after it.
  const runs: { from: number; to: number }[] = [];
  buckets.forEach((b, i) => {
    if (b.events === 0) return;
    const run = runs.at(-1);
    if (run && run.to === i - 1) run.to = i;
    else runs.push({ from: i, to: i });
  });
  const half = WIDTH / Math.max(1, buckets.length - 1) / 2;
  const area = (pick: (b: LatencyBucket) => number) => runs.map(({ from, to }) => {
    const depth = (i: number) => y(pick(buckets[i]!)).toFixed(1);
    const [left, right] = [Math.max(0, x(from) - half).toFixed(1), Math.min(WIDTH, x(to) + half).toFixed(1)];
    const between = buckets.slice(from, to + 1).map((_, n) => `L${x(from + n).toFixed(1)} ${depth(from + n)}`).join(" ");
    return `M${left} ${surface} L${left} ${depth(from)} ${between} L${right} ${depth(to)} L${right} ${surface}Z`;
  }).join(" ");
  const worst = buckets.reduce((a, b) => (b.p99 > a.p99 ? b : a), buckets[0]!);
  const [from, to] = [buckets[0]!.start.getTime(), buckets.at(-1)!.start.getTime()];
  const { ticks: moments, daily } = timeTicks(from, to);
  // A label at the very edge would be cut off.
  const times = moments.map((at) => ({ left: (100 * (at - from)) / Math.max(1, to - from), text: (daily ? day : hour).format(at) })).filter((t) => t.left > 4 && t.left < 96);
  const ticks = TICKS.filter((t) => t < deepest);

  return (
    <figure>
      <div className="relative">
        <svg viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label={`${label}. The slowest period reached a P99 of ${formatMs(worst.p99)}.`}>
          <path d={area((b) => b.p99)} fill="var(--color-deep)" />
          <path d={area((b) => b.p95)} fill="var(--color-middle)" />
          <path d={area((b) => b.p50)} fill="var(--color-shallow)" />
          {ticks.map((t) => <line key={t} x1="0" x2={WIDTH} y1={y(t)} y2={y(t)} stroke="var(--color-ink)" strokeOpacity="0.16" vectorEffect="non-scaling-stroke" />)}
          <line x1="0" x2={WIDTH} y1={surface} y2={surface} stroke="var(--color-ink)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          {buckets.map((b, i) => b.events > 0 && b.errors / b.events > 0.02 && <rect key={i} x={x(i) - 8} y={surface - 9} width="16" height="7" fill="var(--color-buoy)" />)}
        </svg>
        {/* Text sits outside the stretched SVG, so letters keep their shape at any width. */}
        <div aria-hidden className="num pointer-events-none absolute inset-0 text-xs text-ink">
          <span className="absolute left-2 -translate-y-1/2 rounded-sm bg-paper/90 px-1" style={{ top: surface }}>0 ms</span>
          {ticks.map((t) => <span key={t} className="absolute left-2 -translate-y-1/2 rounded-sm bg-paper/90 px-1" style={{ top: y(t) }}>{formatMs(t)}</span>)}
          {times.map(({ left, text }, n) => <span key={text} className={`absolute bottom-1.5 -translate-x-1/2 whitespace-nowrap ${n % 2 ? "hidden sm:block" : ""}`} style={{ left: `${left}%` }}>{text}</span>)}
        </div>
        <ChartReader label={label} points={buckets.map((b) => ({ title: `${formatUtc(b.start).slice(0, -3)} UTC`, lines: b.events === 0 ? ["No events"] : [`P50 ${formatMs(b.p50)}`, `P95 ${formatMs(b.p95)}`, `P99 ${formatMs(b.p99)}`, `${formatNumber(b.events)} events, ${formatPercent((100 * b.errors) / b.events)} failed`] }))} />
      </div>
      <figcaption className={`mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted ${legendClass}`}>
        <Key color="bg-shallow">P50, half of all requests are faster</Key>
        <Key color="bg-middle">P95</Key>
        <Key color="bg-deep">P99, the slowest 1 in 100</Key>
        <Key color="bg-buoy">Over 2% of requests failed</Key>
      </figcaption>
    </figure>
  );
}

const Key = ({ color, children }: { color: string; children: string }) => (
  <span className="inline-flex items-center gap-2"><span aria-hidden className={`h-2.5 w-4 rounded-[2px] ${color}`} />{children}</span>
);
