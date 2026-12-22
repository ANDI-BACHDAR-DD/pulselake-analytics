import Link from "next/link";
import type { ReactNode } from "react";
import { RANGES, type RangeKey } from "@/lib/ranges";

export const Section = ({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) => (
  <section aria-labelledby={id}>
    <h2 id={id} className="text-2xl font-bold tracking-tight">{title}</h2>
    {intro && <p className="mt-1 max-w-[75ch] text-muted">{intro}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

export const PageTitle = ({ title, intro }: { title: string; intro: ReactNode }) => (
  <header>
    <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
    <p className="mt-2 max-w-[75ch] text-muted">{intro}</p>
  </header>
);

/** Links rather than buttons, so a period can be bookmarked and the back button works. */
export const RangePicker = ({ current }: { current: RangeKey }) => (
  <nav aria-label="Period" className="inline-flex rounded-md border bg-paper">
    {(Object.keys(RANGES) as RangeKey[]).map((key) => (
      <Link key={key} href={key === "7d" ? "/dashboard" : `/dashboard?range=${key}`} scroll={false} aria-current={key === current ? "page" : undefined} className="px-4 py-2 text-sm font-semibold first:rounded-l-md last:rounded-r-md hover:bg-mist aria-[current=page]:bg-ink aria-[current=page]:text-white">{RANGES[key].label}</Link>
    ))}
  </nav>
);
