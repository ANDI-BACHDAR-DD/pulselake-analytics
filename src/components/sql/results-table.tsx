"use client";

import { createColumnHelper, createPaginatedRowModel, createSortedRowModel, rowPaginationFeature, rowSortingFeature, tableFeatures, useTable } from "@tanstack/react-table";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/sql/chart";
import type { Cell, Column } from "@/lib/sql/types";
import { formatNumber } from "@/lib/utils";

const PAGE = 50;
const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), rowPaginationFeature, paginatedRowModel: createPaginatedRowModel() });
const helper = createColumnHelper<typeof features, Cell[]>();
const show = (cell: Cell, kind: Column["kind"]) => (cell === null ? <span className="text-muted italic">null</span> : kind === "time" ? formatTime(cell) : cell);

export function ResultsTable({ columns, rows }: { columns: Column[]; rows: Cell[][] }) {
  // Columns are addressed by position: SQL allows two with the same name.
  const definitions = useMemo(() => helper.columns(columns.map((column, i) => helper.accessor((row) => row[i] ?? undefined, {
    id: String(i), header: column.name, sortUndefined: "last",
    sortFn: column.kind === "number" ? (a, b) => Number(a.original[i]) - Number(b.original[i]) : (a, b) => (a.original[i] ?? "").localeCompare(b.original[i] ?? "", "en", { numeric: true }),
    cell: ({ row }) => show(row.original[i] ?? null, column.kind),
  }))), [columns]);
  const table = useTable({ features, data: rows, columns: definitions, initialState: { pagination: { pageIndex: 0, pageSize: PAGE } } });
  const { pageIndex } = table.state.pagination;
  const right = (i: number) => (columns[i]!.kind === "number" ? "text-right" : "text-left");

  return (
    <div>
      <div tabIndex={0} role="region" aria-label="Query results" className="max-h-[32rem] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-paper shadow-[inset_0_-1px_var(--color-line)]">
            <tr>
              {table.getFlatHeaders().map((header, i) => {
                const sorted = header.column.getIsSorted();
                return (
                  <th key={header.id} scope="col" aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined} className={`p-0 font-semibold ${right(i)}`}>
                    <button type="button" onClick={header.column.getToggleSortingHandler()} className={`flex w-full items-center gap-1.5 px-4 py-2.5 whitespace-nowrap hover:bg-mist ${right(i) === "text-right" ? "justify-end" : ""}`}>
                      <table.FlexRender header={header} />
                      {sorted && (sorted === "asc" ? <ArrowUp aria-hidden className="size-3.5" /> : <ArrowDown aria-hidden className="size-3.5" />)}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id}>
                {row.getAllCells().map((cell, i) => (
                  <td key={cell.id} title={(cell.row.original[i]?.length ?? 0) > 60 ? cell.row.original[i]! : undefined} className={`max-w-96 truncate px-4 py-2 ${right(i)} ${columns[i]!.kind === "json" ? "font-code text-[0.92em]" : ""}`}>
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-sm">
          <p className="num">Rows {formatNumber(pageIndex * PAGE + 1)} to {formatNumber(Math.min(rows.length, (pageIndex + 1) * PAGE))} of {formatNumber(rows.length)}</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Previous</Button>
            <Button variant="outline" size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
