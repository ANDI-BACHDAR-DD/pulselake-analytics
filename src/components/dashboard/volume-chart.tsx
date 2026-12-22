"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { timeTicks } from "@/lib/sql/chart";
import { formatNumber, formatUtc } from "@/lib/utils";

export type VolumePoint = { at: number; succeeded: number; refused: number; failed: number };
const SERIES = [
  { key: "succeeded", label: "Succeeded (2xx, 3xx)", color: "#3f93a8" },
  { key: "refused", label: "Refused (4xx)", color: "#7a5ea8" },
  { key: "failed", label: "Failed (5xx)", color: "#c93a14" },
] as const;
const TICK = { fill: "#4a616c", fontSize: 12 };
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function Hint({ active, payload }: { active?: boolean; payload?: readonly { payload?: VolumePoint }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="num rounded-md border bg-paper px-3 py-2 text-sm shadow-sm">
      <p className="font-semibold">{formatUtc(new Date(point.at)).slice(0, -3)} UTC</p>
      {SERIES.map(({ key, label, color }) => (
        <p key={key} className="flex items-center gap-2 text-muted"><span aria-hidden className="h-2.5 w-2.5 rounded-[2px]" style={{ background: color }} />{label}: {formatNumber(point[key])}</p>
      ))}
    </div>
  );
}

export default function VolumeChart({ points }: { points: VolumePoint[] }) {
  const size = points.length > 1 ? points[1]!.at - points[0]!.at : 1;
  const { ticks, daily } = timeTicks(points[0]?.at ?? 0, points.at(-1)?.at ?? 0);
  // Bars start at odd moments, such as 09:47. The one that contains a round time carries its label.
  const labels = new Map(ticks.flatMap((t) => { const p = points.find(({ at }) => at <= t && t < at + size); return p ? [[p.at, (daily ? day : hour).format(t)] as const] : []; }));
  const total = (key: (typeof SERIES)[number]["key"]) => formatNumber(points.reduce((sum, p) => sum + p[key], 0));
  return (
    <figure>
      <div role="img" aria-label={`Requests over time: ${total("succeeded")} succeeded, ${total("refused")} were refused and ${total("failed")} failed.`} className="h-60">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 900, height: 240 }}>
          <BarChart data={points} margin={{ top: 12, right: 16, bottom: 0, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="#dfe7e9" />
            <XAxis dataKey="at" ticks={[...labels.keys()]} interval="preserveStart" minTickGap={16} tickFormatter={(at: number) => labels.get(at) ?? ""} tick={TICK} tickLine={false} axisLine={{ stroke: "#7b929c" }} />
            <YAxis tick={TICK} tickLine={false} axisLine={false} width={48} allowDecimals={false} tickFormatter={(n: number) => formatNumber(n)} />
            <Tooltip cursor={{ fill: "#eaf0f1" }} content={<Hint />} isAnimationActive={false} />
            {SERIES.map(({ key, color }) => <Bar key={key} dataKey={key} stackId="requests" fill={color} stroke="#fff" strokeWidth={0.75} maxBarSize={24} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-6 gap-y-1 px-4 text-sm text-muted">
        {SERIES.map(({ key, label, color }) => <span key={key} className="inline-flex items-center gap-2"><span aria-hidden className="h-2.5 w-4 rounded-[2px]" style={{ background: color }} />{label}</span>)}
      </figcaption>
    </figure>
  );
}
