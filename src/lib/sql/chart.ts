import type { Cell, ChartType, Column } from "./types";

export const MAX_BARS = 30;
export type Point = { x: string; at: number | null; y: number | null };
export type Chartable = {
  /** Index of the column along the axis. */
  axis: number;
  /** Indexes of the columns that can be drawn. One at a time: two measures with different units do not share a scale. */
  measures: number[];
  canLine: boolean;
};

/** Which columns of a result can become a chart, or null when it has no number to draw or nothing to draw it against. */
export function chartable(columns: Column[]): Chartable | null {
  const numbers = columns.flatMap((c, i) => (c.kind === "number" ? [i] : []));
  const time = columns.findIndex((c) => c.kind === "time");
  const label = columns.findIndex((c) => c.kind === "text" || c.kind === "boolean");
  const axis = time >= 0 ? time : label >= 0 ? label : numbers.length > 1 ? numbers[0]! : -1;
  const measures = numbers.filter((i) => i !== axis);
  if (axis < 0 || measures.length === 0) return null;
  return { axis, measures, canLine: columns[axis]!.kind !== "text" && columns[axis]!.kind !== "boolean" };
}

/** The view to open with when nobody has chosen one: change over time as a line, a short ranking as bars, rows of detail as a table. */
export function suggestChart(columns: Column[], rowCount: number): ChartType {
  const chart = chartable(columns);
  if (!chart || rowCount < 2) return "TABLE";
  if (columns[chart.axis]!.kind === "time") return new Set(columns.map((c) => c.kind)).has("text") || columns.length > 4 ? "TABLE" : "LINE";
  return rowCount <= MAX_BARS && columns.length <= 5 ? "BAR" : "TABLE";
}

const toNumber = (cell: Cell | undefined): number | null => {
  const n = cell === null || cell === undefined || cell === "" ? NaN : Number(cell);
  return Number.isFinite(n) ? n : null;
};
const byTime = (a: Point, b: Point) => (a.at ?? 0) - (b.at ?? 0);

export function points(columns: Column[], rows: Cell[][], axis: number, measure: number, type: "BAR" | "LINE"): Point[] {
  const kind = columns[axis]!.kind;
  const all = rows.map((row): Point => {
    const cell = row[axis] ?? null;
    const at = cell === null ? null : kind === "time" ? Date.parse(cell) : kind === "number" ? toNumber(cell) : null;
    return { x: cell === null ? "(empty)" : kind === "time" ? formatTime(cell) : cell, at: Number.isNaN(at) ? null : at, y: toNumber(row[measure]) };
  });
  // A line only makes sense from left to right in time. Bars keep the order the query asked for.
  return type === "LINE" ? all.filter((p) => p.at !== null).sort(byTime) : all.slice(0, MAX_BARS);
}

/** 2026-12-22T09:49:38.123+00:00 becomes 2026-12-22 09:49:38. The sandbox always answers in UTC. */
export function formatTime(cell: string): string {
  const [date = "", rest = ""] = cell.split("T");
  const time = rest.replace(/(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)?$/, "");
  return time && time !== "00:00:00" ? `${date} ${time}` : date;
}

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const STEPS = [1, 5, 15, 30, 60, 180, 360, 720, 1440, 2880, 7 * 1440, 30 * 1440, 90 * 1440, 365 * 1440].map((m) => m * MINUTE);

/** Round moments for a time axis, about seven at most, so no label appears twice. Longer than a day and a half is labelled with dates, shorter with times. */
export function timeTicks(from: number, to: number): { ticks: number[]; daily: boolean } {
  const daily = to - from > 1.5 * DAY;
  const step = STEPS.find((s) => (to - from) / s <= 7 && (!daily || s >= DAY)) ?? STEPS.at(-1)!;
  const ticks: number[] = [];
  for (let at = Math.ceil(from / step) * step; at <= to; at += step) ticks.push(at);
  return { ticks, daily };
}
