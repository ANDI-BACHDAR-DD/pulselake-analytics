"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { filterSchema, logsHref, PERIODS, STATUS_FILTERS, type LogFilter } from "@/lib/logs-filter";

const REFRESH_MS = 5000;

/** An ordinary GET form underneath: without JavaScript the button submits it and the server reads the same parameters. */
export function LogFilters({ filter, services }: { filter: LogFilter; services: string[] }) {
  const router = useRouter();
  const [live, setLive] = useState(false);
  const [pending, start] = useTransition();
  // Older pages do not change, so following along only makes sense on the first one.
  const canFollow = !filter.before;

  useEffect(() => {
    if (!live || !canFollow) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, canFollow, router]);

  const apply = (form: HTMLFormElement) => start(() => router.push(logsHref(filterSchema.parse(Object.fromEntries(new FormData(form)) as Record<string, string>)), { scroll: false }));
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); apply(e.currentTarget); };
  const choose = (e: { currentTarget: HTMLSelectElement }) => { if (e.currentTarget.form) apply(e.currentTarget.form); };
  const filtered = Boolean(filter.q || filter.service || filter.status || filter.slower || filter.period);

  return (
    <form action="/dashboard/logs" onSubmit={submit} aria-label="Filter events" aria-busy={pending} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_8.5rem]">
        <Labelled label="Search" id="q" className="sm:col-span-2 lg:col-span-1"><Input id="q" name="q" type="search" defaultValue={filter.q} maxLength={100} placeholder="Event, endpoint, user or metadata" /></Labelled>
        <Labelled label="Service" id="service"><Select id="service" name="service" defaultValue={filter.service ?? ""} onChange={choose}><option value="">All services</option>{services.map((s) => <option key={s}>{s}</option>)}</Select></Labelled>
        <Labelled label="Status" id="status"><Select id="status" name="status" defaultValue={filter.status ?? ""} onChange={choose}><option value="">Any status</option>{Object.entries(STATUS_FILTERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Labelled>
        <Labelled label="Period" id="period"><Select id="period" name="period" defaultValue={filter.period ?? "7d"} onChange={choose}>{Object.entries(PERIODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Labelled>
        <Labelled label="Slower than (ms)" id="slower"><Input id="slower" name="slower" type="number" min={1} max={600000} defaultValue={filter.slower} placeholder="0" /></Labelled>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button type="submit" disabled={pending}><Search aria-hidden />{pending ? "Searching" : "Search"}</Button>
        {filtered && <Link href="/dashboard/logs" className="font-medium underline underline-offset-4">Clear filters</Link>}
        {canFollow && (
          <label className="flex cursor-pointer items-center gap-2 sm:ml-auto">
            <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} className="size-4.5 accent-action" />
            Follow new events{live && <span className="text-muted">, every 5 seconds</span>}
          </label>
        )}
      </div>
    </form>
  );
}

const Labelled = ({ id, label, className, children }: { id: string; label: string; className?: string; children: React.ReactNode }) => (
  <div className={className}><label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>{children}</div>
);
