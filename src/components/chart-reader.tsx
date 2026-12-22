"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";

/** Reads values off a chart drawn on the server: a line under the pointer and the numbers next to it. Arrow keys work too. */
export function ChartReader({ label, points }: { label: string; points: { title: string; lines: string[] }[] }) {
  const [index, setIndex] = useState<number>();
  const last = points.length - 1;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setIndex(Math.max(0, Math.min(last, Math.round(((e.clientX - left) / width) * last))));
  };
  const step = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    setIndex((i) => Math.max(0, Math.min(last, (i ?? last) + by)));
  };
  const point = index === undefined ? undefined : points[index];
  const at = ((index ?? 0) / Math.max(1, last)) * 100;
  return (
    <div tabIndex={0} role="group" aria-label={`${label}. Use the arrow keys to read it.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setIndex(undefined)} onKeyDown={step} onBlur={() => setIndex(undefined)} className="absolute inset-0 touch-pan-y focus-visible:-outline-offset-3">
      {point && <>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-ink" style={{ left: `${at}%` }} />
        <div role="status" className={`num pointer-events-none absolute top-10 z-10 rounded-md border bg-paper px-3 py-2 text-sm whitespace-nowrap shadow-sm ${at > 60 ? "-translate-x-[calc(100%+0.75rem)]" : "translate-x-3"}`} style={{ left: `${at}%` }}>
          <p className="font-semibold">{point.title}</p>
          {point.lines.map((line) => <p key={line} className="text-muted">{line}</p>)}
        </div>
      </>}
    </div>
  );
}
