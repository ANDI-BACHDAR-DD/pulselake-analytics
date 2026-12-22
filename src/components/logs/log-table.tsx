"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { LogEntry } from "@/lib/logs";
import { logsHref, type LogFilter } from "@/lib/logs-filter";
import { formatMs, formatUtc } from "@/lib/utils";

const tone = (status: number) => (status >= 500 ? "font-semibold text-buoy" : status >= 400 ? "font-semibold text-refused" : "");

export function LogTable({ entries, filter }: { entries: LogEntry[]; filter: LogFilter }) {
  const [selected, setSelected] = useState<LogEntry>();
  return (
    <>
      <div tabIndex={0} role="region" aria-label="Events" className="overflow-x-auto rounded-lg border bg-paper">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              {["Time", "Event", "Service", "Endpoint"].map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}
              {["Status", "Latency"].map((h) => <th key={h} scope="col" className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {entries.map((e) => (
              // The whole row can be clicked with a mouse; the button in it is what a keyboard or screen reader uses.
              <tr key={e.id} onClick={() => setSelected(e)} className={`cursor-pointer hover:bg-mist ${selected?.id === e.id ? "bg-action-soft" : ""}`}>
                <td className="px-4 py-1.5 whitespace-nowrap"><time dateTime={e.at}>{formatUtc(e.at)}</time></td>
                <td className="px-4 py-1.5 whitespace-nowrap"><button type="button" aria-haspopup="dialog" className="font-medium underline-offset-4 hover:underline">{e.eventName}</button></td>
                <td className="px-4 py-1.5 whitespace-nowrap">{e.service}</td>
                <td className="px-4 py-1.5 font-code text-[0.92em] whitespace-nowrap">{e.endpoint}</td>
                <td className={`px-4 py-1.5 text-right ${tone(e.statusCode)}`}>{e.statusCode}</td>
                <td className="px-4 py-1.5 text-right whitespace-nowrap">{formatMs(e.latencyMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog.Root open={selected !== undefined} onOpenChange={(open) => { if (!open) setSelected(undefined); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 right-0 z-50 w-[min(30rem,100vw)] overflow-y-auto border-l bg-paper p-5 sm:p-7">
            {selected && <Detail entry={selected} filter={filter} onLeave={() => setSelected(undefined)} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function Detail({ entry, filter, onLeave }: { entry: LogEntry; filter: LogFilter; onLeave: () => void }) {
  const keys = Object.keys(entry.metadata);
  const link = "font-medium underline underline-offset-4 hover:text-action";
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <Dialog.Title className="font-display text-2xl font-bold tracking-tight break-all">{entry.eventName}</Dialog.Title>
        <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close" className="-mt-1 -mr-2"><X aria-hidden /></Button></Dialog.Close>
      </div>
      <dl className="mt-5 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2.5">
        <Row label="Time (UTC)"><time dateTime={entry.at}>{entry.at.replace("T", " ").replace(/(\.\d{3})\d*Z$/, "$1")}</time></Row>
        <Row label="Status"><span className={tone(entry.statusCode)}>{entry.statusCode}</span></Row>
        <Row label="Latency">{formatMs(entry.latencyMs)}</Row>
        <Row label="Service">{entry.service}</Row>
        <Row label="Endpoint"><span className="font-code text-[0.95em]">{entry.endpoint ?? "None"}</span></Row>
        <Row label="User">{entry.user ?? "None"}</Row>
        <Row label="Event id"><span className="font-code text-sm">{entry.id}</span></Row>
      </dl>
      <h3 className="mt-7 font-bold">Metadata</h3>
      {keys.length === 0 ? <p className="mt-1 text-muted">None was sent.</p>
        : <pre tabIndex={0} className="mt-2 overflow-x-auto rounded-lg bg-ink p-4 font-code text-sm leading-relaxed text-white"><code>{JSON.stringify(entry.metadata, null, 2)}</code></pre>}
      <ul className="mt-6 space-y-2">
        {entry.user && <li><Link onClick={onLeave} href={logsHref({ period: "all", q: entry.user })} className={link}>Everything this user did</Link></li>}
        <li><Link onClick={onLeave} href={logsHref({ ...filter, before: undefined, service: entry.service })} className={link}>Only {entry.service}</Link></li>
      </ul>
    </>
  );
}
const Row = ({ label, children }: { label: string; children: ReactNode }) => <><dt className="text-muted">{label}</dt><dd className="num break-all">{children}</dd></>;
