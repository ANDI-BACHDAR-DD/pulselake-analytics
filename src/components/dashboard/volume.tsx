"use client";

import dynamic from "next/dynamic";

/** Recharts is the heaviest part of the dashboard, so the numbers above it do not wait for it. */
export const Volume = dynamic(() => import("./volume-chart"), { ssr: false, loading: () => <div className="grid h-[17rem] place-items-center text-muted">Drawing the chart.</div> });
