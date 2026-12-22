"use client";

import { Download, LoaderCircle, Play, Save, Sparkles, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { askForSql, deleteQueryAction, runSql, saveQueryAction } from "@/app/dashboard/sql/actions";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, FormMessage, Input } from "@/components/ui/field";
import { chartable, MAX_BARS, suggestChart } from "@/lib/sql/chart";
import { toCsv, toJson } from "@/lib/sql/export";
import type { MetadataKey } from "@/lib/sql/schema-info";
import type { Outcome, SavedQuery } from "@/lib/sql/studio";
import type { ChartType, QueryResult } from "@/lib/sql/types";
import { formatMs, formatNumber } from "@/lib/utils";
import { Editor } from "./editor";
import { ResultsTable } from "./results-table";

// Charts are the heaviest part of the page and most results open as a table.
const ResultChart = dynamic(() => import("./result-chart"), { ssr: false, loading: () => <p className="p-5 text-muted">Drawing the chart.</p> });

const EXAMPLES = ["Which endpoints fail most often?", "How did P99 latency change per hour in the last 3 days?", "What share of checkouts ends in an order, by region?"];

type Props = {
  projectId: string; first: SavedQuery; initial: Outcome; queries: SavedQuery[]; columns: { name: string; type: string }[]; metadataKeys: MetadataKey[]; aiEnabled: boolean; canSave: boolean;
};

export function Studio({ projectId, first, initial, queries, columns, metadataKeys, aiEnabled, canSave }: Props) {
  const [sql, setSql] = useState(first.sql);
  const [outcome, setOutcome] = useState(initial);
  // The error marker belongs to the text that failed. After an edit it could point at the wrong line.
  const [ranSql, setRanSql] = useState(first.sql);
  const [title, setTitle] = useState(first.title);
  const [view, setView] = useState<ChartType>(first.chartType);
  const [note, setNote] = useState<string>();
  const [askError, setAskError] = useState<string>();
  const [running, startRun] = useTransition();
  const [asking, startAsk] = useTransition();
  const editor = useRef<HTMLTextAreaElement>(null);
  const busy = running || asking;

  /** `wanted` is the view a saved query was made for. Without it the result decides. */
  const show = async (text: string, wanted?: ChartType) => {
    const next = await runSql(projectId, text);
    setOutcome(next);
    setRanSql(text);
    if (next.ok) setView(wanted ?? suggestChart(next.result.columns, next.result.rows.length));
  };
  const run = () => { if (!busy) startRun(() => show(sql)); };
  const open = (query: SavedQuery) => {
    if (busy) return;
    setSql(query.sql);
    setTitle(query.title);
    setNote(undefined);
    startRun(() => show(query.sql, query.chartType));
  };
  const ask = (question: string) => {
    if (busy) return;
    setAskError(undefined);
    startAsk(async () => {
      const answer = await askForSql(projectId, question);
      if (!answer.ok) return setAskError(answer.error);
      setSql(answer.sql);
      setTitle(question);
      setNote(answer.explanation);
      await show(answer.sql);
    });
  };
  const insert = (text: string) => {
    const area = editor.current;
    if (!area) return;
    area.focus();
    area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
    setSql(area.value);
  };
  const edited = sql !== ranSql;

  return (
    <div className="grid gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-6">
        <AskForm enabled={aiEnabled} asking={asking} disabled={busy} error={askError} onAsk={ask} />

        <section aria-label="Query" className="rounded-lg border border-ink">
          <Editor ref={editor} value={sql} onChange={setSql} onRun={run} errorLine={!outcome.ok && !edited ? outcome.failure.line : undefined} />
          <div className="flex flex-wrap items-center gap-3 rounded-b-lg bg-paper p-3">
            <Button onClick={run} disabled={busy || !sql.trim()}>{running ? <LoaderCircle className="animate-spin" aria-hidden /> : <Play aria-hidden />}{running ? "Running" : "Run query"}</Button>
            <span className="hidden text-sm text-muted sm:inline">or press Ctrl + Enter</span>
            {canSave && <div className="ml-auto"><SaveDialog projectId={projectId} sql={sql} title={title} chartType={view} /></div>}
          </div>
        </section>

        {note && (
          <div className="rounded-lg bg-action-soft p-4 text-action-dark">
            <h2 className="font-semibold">What this query does</h2>
            <p className="mt-1 max-w-[75ch]">{note}</p>
          </div>
        )}

        <div aria-busy={busy} className={busy ? "opacity-60" : ""}>
          {outcome.ok ? <Results result={outcome.result} title={title} view={view} onView={setView} stale={edited} /> : <Failure {...outcome.failure} />}
        </div>
      </div>

      <aside className="space-y-8 lg:order-last">
        <SavedList queries={queries} current={sql} disabled={busy} canDelete={canSave} onOpen={open} />
        <SchemaList columns={columns} metadataKeys={metadataKeys} onInsert={insert} />
      </aside>
    </div>
  );
}

function AskForm({ enabled, asking, disabled, error, onAsk }: { enabled: boolean; asking: boolean; disabled: boolean; error: string | undefined; onAsk: (question: string) => void }) {
  const [question, setQuestion] = useState("");
  if (!enabled) return <p className="rounded-lg border bg-paper px-4 py-3 text-muted">Questions in plain English are switched off on this deployment. SQL works as usual.</p>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onAsk(question);
  };
  return (
    <form onSubmit={submit} noValidate>
      <Field id="question" label="Ask in plain English" error={error}>
        {(p) => (
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input {...p} value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} placeholder={EXAMPLES[0]} />
            <Button type="submit" variant="outline" disabled={disabled}>{asking ? <LoaderCircle className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}{asking ? "Writing SQL" : "Write the SQL"}</Button>
          </div>
        )}
      </Field>
      <ul aria-label="Example questions" className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {EXAMPLES.map((example) => (
          <li key={example}><button type="button" disabled={disabled} onClick={() => { setQuestion(example); onAsk(example); }} className="text-left text-action underline underline-offset-4 hover:decoration-2 disabled:opacity-55">{example}</button></li>
        ))}
      </ul>
    </form>
  );
}

const VIEWS: { type: ChartType; label: string }[] = [{ type: "TABLE", label: "Table" }, { type: "BAR", label: "Bars" }, { type: "LINE", label: "Line" }];

function Results({ result, title, view, onView, stale }: { result: QueryResult; title: string; view: ChartType; onView: (view: ChartType) => void; stale: boolean }) {
  const { columns, rows, truncated, ms } = result;
  const chart = chartable(columns);
  const [measure, setMeasure] = useState<number>();
  const available = (type: ChartType) => type === "TABLE" || (chart !== null && rows.length > 0 && (type === "BAR" || chart.canLine));
  // A view chosen for the last result may not fit this one.
  const shown = available(view) ? view : "TABLE";
  const drawn = chart && (measure !== undefined && chart.measures.includes(measure) ? measure : chart.measures[0]!);

  return (
    <section aria-label="Results" className="rounded-lg border bg-paper">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b px-4 py-3">
        <p role="status" className="num">
          <strong className="font-semibold">{formatNumber(rows.length)} {rows.length === 1 ? "row" : "rows"}</strong> in {formatMs(Math.max(1, ms))}
          {truncated && <span className="text-muted">, cut off here. Add a LIMIT or a filter.</span>}
          {stale && <span className="text-muted">. The query has changed since.</span>}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Show as" className="flex rounded-md border">
            {VIEWS.map(({ type, label }) => (
              <button key={type} type="button" aria-pressed={shown === type} disabled={!available(type)} onClick={() => onView(type)} className="h-9 px-3.5 text-sm font-semibold first:rounded-l-md last:rounded-r-md hover:bg-mist disabled:text-muted disabled:opacity-50 aria-pressed:bg-ink aria-pressed:text-white">{label}</button>
            ))}
          </div>
          <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={() => download(title, "csv", toCsv(columns, rows))}><Download aria-hidden />CSV</Button>
          <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={() => download(title, "json", toJson(columns, rows))}><Download aria-hidden />JSON</Button>
        </div>
      </div>
      {rows.length === 0 ? <p className="px-4 py-8 text-muted">The query ran and found nothing. Try a longer period or fewer conditions.</p>
        : shown === "TABLE" || !chart || drawn === null ? <ResultsTable key={ms} columns={columns} rows={rows} />
        : (
          <div className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              {chart.measures.length > 1 ? (
                <label className="flex items-center gap-2 font-medium">Measure
                  <select value={drawn} onChange={(e) => setMeasure(Number(e.target.value))} className="h-9 rounded-md border border-[#7b929c] bg-paper px-2.5">
                    {chart.measures.map((i) => <option key={i} value={i}>{columns[i]!.name}</option>)}
                  </select>
                </label>
              ) : <p className="font-medium">{columns[drawn]!.name}</p>}
              <p className="text-muted">by {columns[chart.axis]!.name}{shown === "BAR" && rows.length > MAX_BARS && `, first ${MAX_BARS} of ${formatNumber(rows.length)} rows`}</p>
            </div>
            <ResultChart columns={columns} rows={rows} axis={chart.axis} measure={drawn} type={shown} />
          </div>
        )}
    </section>
  );
}

const Failure = ({ message, hint, line }: { message: string; hint?: string; line?: number }) => (
  <div role="alert" className="rounded-lg bg-buoy-soft p-4 text-buoy">
    <p className="font-semibold break-words">{line ? `Line ${line}: ` : ""}{message}</p>
    {hint && <p className="mt-1 break-words">{hint}</p>}
  </div>
);

function SavedList({ queries, current, disabled, canDelete, onOpen }: { queries: SavedQuery[]; current: string; disabled: boolean; canDelete: boolean; onOpen: (query: SavedQuery) => void }) {
  return (
    <section aria-labelledby="saved">
      <h2 id="saved" className="text-lg font-bold">Saved queries</h2>
      {queries.length === 0 ? <p className="mt-2 text-sm text-muted">Queries you save appear here.</p> : (
        <ul className="mt-2 divide-y border-y">
          {queries.map((q) => (
            <li key={q.id} className="flex items-center">
              <button type="button" disabled={disabled} aria-current={q.sql === current ? "true" : undefined} onClick={() => onOpen(q)} className="flex-1 py-2.5 pr-2 text-left leading-snug hover:text-action hover:underline hover:underline-offset-4 aria-[current=true]:font-semibold aria-[current=true]:text-action">{q.title}</button>
              {canDelete && (
                <Confirm
                  trigger={<Button variant="ghost" size="icon" aria-label={`Delete ${q.title}`}><Trash2 aria-hidden /></Button>}
                  title={`Delete "${q.title}"?`} description="The query is removed from this project. The events stay." action="Delete query" onConfirm={() => void deleteQueryAction(q.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {!canDelete && <p className="mt-2 text-sm text-muted">The demo is shared, so this list is fixed.</p>}
    </section>
  );
}

function SchemaList({ columns, metadataKeys, onInsert }: { columns: { name: string; type: string }[]; metadataKeys: MetadataKey[]; onInsert: (text: string) => void }) {
  const row = "flex w-full items-baseline justify-between gap-3 py-1 text-left hover:text-action hover:underline hover:underline-offset-4";
  return (
    <section aria-labelledby="schema">
      <h2 id="schema" className="text-lg font-bold">Table <code className="font-code text-base">event_logs</code></h2>
      <p className="mt-1 mb-2 text-sm text-muted">Select a name to add it to the query.</p>
      <ul className="text-sm">
        {columns.map((c) => <li key={c.name}><button type="button" onClick={() => onInsert(c.name)} className={row}><code className="font-code">{c.name}</code><span className="text-muted">{c.type}</span></button></li>)}
      </ul>
      {metadataKeys.length > 0 && <>
        <h3 className="mt-5 mb-1 font-bold">In <code className="font-code">metadata</code></h3>
        <ul className="text-sm">
          {metadataKeys.map(({ key, type, example }) => (
            <li key={key}><button type="button" title={`For example: ${example}`} onClick={() => onInsert(reference(key, type))} className={row}><code className="min-w-0 truncate font-code">{key}</code><span className="text-muted">{type}</span></button></li>
          ))}
        </ul>
      </>}
    </section>
  );
}
/** ->> always gives text, so a number needs converting before it can be compared or added up. */
const reference = (key: string, type: string) => {
  const text = `metadata->>'${key.replaceAll("'", "''")}'`;
  return type === "number" ? `(${text})::numeric` : text;
};

function SaveDialog({ projectId, sql, title, chartType }: { projectId: string; sql: string; title: string; chartType: ChartType }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, start] = useTransition();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("query-title"));
    start(async () => {
      const result = await saveQueryAction(projectId, { title: name, sql, chartType });
      setError(result.error);
      if (!result.error) setOpen(false);
    });
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(undefined); }} trigger={<Button variant="outline"><Save aria-hidden />Save query</Button>} title="Save query" description="It is saved with the view you have open now.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field id="query-title" label="Name">{(p) => <Input {...p} defaultValue={title.slice(0, 120)} maxLength={120} />}</Field>
        <FormMessage>{error}</FormMessage>
        <Button type="submit" disabled={saving}>{saving ? "Saving query" : "Save query"}</Button>
      </form>
    </Dialog>
  );
}

function download(title: string, extension: "csv" | "json", content: string) {
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "query";
  const url = URL.createObjectURL(new Blob([content], { type: extension === "csv" ? "text/csv;charset=utf-8" : "application/json" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `pulselake-${name}.${extension}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
