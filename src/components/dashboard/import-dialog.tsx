"use client";

import { FileUp, LoaderCircle } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { importEvents } from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Field, FormMessage, Input, Select } from "@/components/ui/field";
import { FIELDS, guessMapping, toEvents, type FieldName, type Fixed, type Mapping } from "@/lib/import/map";
import { MAX_FILE_BYTES, parseFile, type Table } from "@/lib/import/parse";
import { batchSchema } from "@/lib/ingest/schema";
import { formatNumber } from "@/lib/utils";

/** Smaller than the API's limit, so one request stays well under a server action's 1 MB. */
const ROWS_PER_REQUEST = 500;
const SAMPLE = "/samples/clickstream.csv";

type Loaded = { name: string; table: Table };

export function ImportDialog({ projectId, retentionDays, variant = "outline" }: { projectId: string; retentionDays: number; variant?: "default" | "outline" }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open} onOpenChange={setOpen} title="Import events" description="From a CSV or JSON file with a row per event. Up to 5,000 rows and 2 MB."
      trigger={<Button variant={variant}><FileUp aria-hidden />Import CSV or JSON</Button>}
    >
      <Importer projectId={projectId} retentionDays={retentionDays} />
    </Dialog>
  );
}

function Importer({ projectId, retentionDays }: { projectId: string; retentionDays: number }) {
  const [file, setFile] = useState<Loaded>();
  const [problem, setProblem] = useState<string>();
  const [stored, setStored] = useState<number>();

  const load = async (name: string, read: () => Promise<string>, size = 0) => {
    setProblem(undefined);
    try {
      if (size > MAX_FILE_BYTES) throw new Error("The file is larger than 2 MB. Split it and import the parts.");
      setFile({ name, table: parseFile(name, await read()) });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The file could not be read.");
    }
  };

  if (stored !== undefined) {
    return (
      <div className="space-y-5">
        <FormMessage tone="success">{formatNumber(stored)} events stored. The overview already includes them.</FormMessage>
        <DialogClose asChild><Button>Done</Button></DialogClose>
      </div>
    );
  }
  if (file) return <MapColumns key={file.name} file={file} projectId={projectId} retentionDays={retentionDays} onBack={() => setFile(undefined)} onDone={setStored} />;
  return (
    <div className="space-y-5">
      <Field id="file" label="File">{(p) => (
        <input
          type="file" accept=".csv,.tsv,.txt,.json,.jsonl,.ndjson" {...p}
          onChange={(e) => { const chosen = e.target.files?.[0]; if (chosen) void load(chosen.name, () => chosen.text(), chosen.size); }}
          className="block w-full rounded-md border border-[#7b929c] p-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-action-soft file:px-3 file:py-1.5 file:font-semibold file:text-action-dark"
        />
      )}</Field>
      <FormMessage>{problem}</FormMessage>
      <p className="text-muted">No file at hand? <Button variant="link" size="inline" onClick={() => void load("clickstream.csv", async () => { const r = await fetch(SAMPLE); if (!r.ok) throw new Error("The sample could not be loaded. Try again."); return r.text(); })}>Use the sample clickstream</Button>, 400 rows from an online shop.</p>
    </div>
  );
}

function MapColumns({ file, projectId, retentionDays, onBack, onDone }: { file: Loaded; projectId: string; retentionDays: number; onBack: () => void; onDone: (stored: number) => void }) {
  const { table } = file;
  const [mapping, setMapping] = useState<Mapping>(() => guessMapping(table.columns));
  const [fixed, setFixed] = useState<Fixed>({ event_name: "imported_event", service: "import" });
  const [shift, setShift] = useState(true);
  const [now] = useState(() => new Date());
  const [progress, setProgress] = useState<number>();
  const [problem, setProblem] = useState<string>();

  const checked = useMemo(() => {
    // The same rules the server applies, one row at a time so that each problem has a row number.
    const schema = batchSchema(retentionDays, now);
    const events = toEvents(table, mapping, fixed, shift ? now.getTime() : undefined);
    const problems: { row: number; text: string }[] = [];
    const valid = events.filter((event, i) => {
      const result = schema.safeParse([event]);
      if (result.success) return true;
      const issue = result.error.issues[0]!;
      const field = FIELDS.find((f) => f.name === issue.path[2])?.label ?? "Other columns";
      problems.push({ row: i + 1, text: `${field}: ${issue.message}` });
      return false;
    });
    return { events, valid, problems };
  }, [table, mapping, fixed, shift, now, retentionDays]);

  const run = async () => {
    setProblem(undefined);
    let stored = 0;
    for (let i = 0; i < checked.valid.length; i += ROWS_PER_REQUEST) {
      setProgress(stored);
      const result = await importEvents(projectId, checked.valid.slice(i, i + ROWS_PER_REQUEST)).catch(() => ({ ok: false as const, error: "The connection was lost." }));
      if (!result.ok) {
        setProgress(undefined);
        setProblem(stored ? `${result.error} ${formatNumber(stored)} rows were already stored; importing the file again would store those twice.` : result.error);
        return;
      }
      stored += result.stored;
    }
    onDone(stored);
  };

  const choose = (field: FieldName, column: string) => setMapping((m) => ({ ...m, [field]: column }));
  const unmapped = table.columns.filter((c) => !Object.values(mapping).includes(c));
  const importing = progress !== undefined;
  return (
    <div className="space-y-6">
      <p><strong className="break-all">{file.name}</strong>, {formatNumber(table.rows.length)} rows. <Button variant="link" size="inline" onClick={onBack} disabled={importing}>Choose another file</Button></p>

      <fieldset disabled={importing} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 font-display text-lg font-bold">Which column is which?</legend>
        {FIELDS.map((f) => (
          <div key={f.name} className="space-y-2">
            <Field id={`map-${f.name}`} label={f.label}>{(p) => (
              <Select {...p} value={mapping[f.name]} onChange={(e) => choose(f.name, e.target.value)}>
                <option value="">{f.required ? "Same for every row" : f.name === "occurred_at" ? "Now, for every row" : "Not in this file"}</option>
                {table.columns.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            )}</Field>
            {f.required && !mapping[f.name] && <Input aria-label={`${f.label} for every row`} value={fixed[f.name as keyof Fixed]} onChange={(e) => setFixed((v) => ({ ...v, [f.name]: e.target.value }))} />}
          </div>
        ))}
      </fieldset>

      {mapping.occurred_at && (
        <label className="flex items-start gap-3">
          <input type="checkbox" checked={shift} disabled={importing} onChange={(e) => setShift(e.target.checked)} className="mt-1 size-4 accent-action" />
          <span>Move all times so the newest event is now<span className="block text-sm text-muted">Good for old samples. This project keeps events for {retentionDays} days, and older ones cannot be imported.</span></span>
        </label>
      )}

      <Preview events={checked.events} />
      {unmapped.length > 0 && <p className="text-sm text-muted">Kept as metadata: {unmapped.join(", ")}.</p>}

      {checked.problems.length > 0 && (
        <div className="rounded-md bg-buoy-soft px-4 py-3 text-buoy">
          <p className="font-semibold">{formatNumber(checked.problems.length)} {checked.problems.length === 1 ? "row" : "rows"} cannot be imported and will be left out.</p>
          <ul className="mt-1 text-sm">{checked.problems.slice(0, 4).map((p) => <li key={p.row}>Row {p.row}. {p.text}</li>)}</ul>
        </div>
      )}
      <FormMessage>{problem}</FormMessage>
      <Button onClick={() => void run()} disabled={importing || checked.valid.length === 0}>
        {importing ? <><LoaderCircle className="animate-spin" aria-hidden />Stored {formatNumber(progress)} of {formatNumber(checked.valid.length)}</> : `Import ${formatNumber(checked.valid.length)} ${checked.valid.length === 1 ? "event" : "events"}`}
      </Button>
    </div>
  );
}

function Preview({ events }: { events: ReturnType<typeof toEvents> }) {
  const show = (value: unknown): ReactNode => (value === undefined || value === "" ? <span className="text-muted">none</span> : String(value));
  return (
    <div tabIndex={0} role="region" aria-label="Preview of the first rows" className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead><tr className="border-b bg-mist">{["Time", "Event", "Service", "Endpoint", "Status", "Latency"].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left font-semibold whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody className="divide-y">
          {events.slice(0, 4).map((e, i) => (
            <tr key={i}>{[typeof e.occurred_at === "string" ? e.occurred_at.replace("T", " ").replace(/\.\d+Z$/, "") : "now", e.event_name, e.service, e.endpoint, e.status_code, e.latency_ms].map((v, n) => <td key={n} className="max-w-52 truncate px-3 py-1.5 whitespace-nowrap">{show(v)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
