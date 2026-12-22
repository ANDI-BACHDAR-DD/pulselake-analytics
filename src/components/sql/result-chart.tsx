"use client";

import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { points, timeTicks } from "@/lib/sql/chart";
import type { Cell, Column } from "@/lib/sql/types";

const compact = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const number = (value: unknown) => (typeof value === "number" ? compact.format(value) : "");
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const TICK = { fill: "#4a616c", fontSize: 12 };
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

type Payload = { payload?: readonly { payload?: { x: string; y: number | null } }[]; active?: boolean };
function Hint({ active, payload, measure }: Payload & { measure: string }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="max-w-64 rounded-md border bg-paper px-3 py-2 text-sm shadow-sm">
      <p className="num font-semibold break-words">{measure}: {point.y === null ? "null" : number(point.y)}</p>
      <p className="break-words text-muted">{point.x}</p>
    </div>
  );
}

/** One measure at a time, always from zero. Two measures with different units never share an axis. */
export default function ResultChart({ columns, rows, axis, measure, type }: { columns: Column[]; rows: Cell[][]; axis: number; measure: number; type: "BAR" | "LINE" }) {
  const data = points(columns, rows, axis, measure, type);
  const isTime = columns[axis]!.kind === "time";
  const name = columns[measure]!.name;
  const label = `${name} by ${columns[axis]!.name}, ${data.length} ${data.length === 1 ? "point" : "points"}. The table view has every value.`;

  if (type === "BAR") {
    const names = data.map((p) => p.x);
    const width = Math.min(190, Math.max(56, 16 + 7 * Math.max(...names.map((n) => Math.min(n.length, 26)))));
    return (
      <div role="img" aria-label={label} style={{ height: data.length * 34 + 16 }}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 300 }}>
          <BarChart data={data.map((p, i) => ({ ...p, row: i }))} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }} barCategoryGap={8}>
            <XAxis type="number" hide domain={[(min: number) => Math.min(0, min), "auto"]} />
            {/* Rows are placed by position, because two rows may carry the same label. */}
            <YAxis type="category" dataKey="row" width={width} interval={0} axisLine={{ stroke: "#7b929c" }} tickLine={false} tick={{ ...TICK, fill: "#0c2530" }} tickFormatter={(i: number) => short(names[i] ?? "", 26)} />
            <Tooltip cursor={{ fill: "#eaf0f1" }} content={<Hint measure={name} />} isAnimationActive={false} />
            {/* A bar of one pixel for zero, because Recharts leaves out the label of a bar without a size. */}
            <Bar dataKey="y" minPointSize={1} fill="#3f93a8" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
              <LabelList dataKey="y" position="right" formatter={number} fill="#0c2530" fontSize={13} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
  const { ticks, daily } = isTime ? timeTicks(data[0]?.at ?? 0, data.at(-1)?.at ?? 0) : { ticks: undefined, daily: false };
  const tick = (at: number) => (!isTime ? compact.format(at) : daily ? day.format(at) : hour.format(at));
  return (
    <div role="img" aria-label={label} className="h-72">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 288 }}>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#dfe7e9" />
          <XAxis dataKey="at" type="number" scale={isTime ? "utc" : "linear"} domain={["dataMin", "dataMax"]} {...(ticks && { ticks })} tickFormatter={tick} tick={TICK} tickLine={false} axisLine={{ stroke: "#7b929c" }} minTickGap={24} />
          <YAxis tick={TICK} tickLine={false} axisLine={false} width={52} tickFormatter={number} domain={[(min: number) => Math.min(0, min), "auto"]} />
          <Tooltip cursor={{ stroke: "#7b929c" }} content={<Hint measure={name} />} isAnimationActive={false} />
          <Line dataKey="y" stroke="#0b5a73" strokeWidth={2} dot={data.length <= 12 ? { r: 4, fill: "#0b5a73", stroke: "#fff", strokeWidth: 2 } : false} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
