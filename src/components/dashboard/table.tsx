import type { ReactNode } from "react";

/** `right` is the first column that holds numbers; those are right-aligned so digits line up. */
export const Table = ({ head, right = head.length, children }: { head: string[]; right?: number; children: ReactNode }) => (
  <div tabIndex={0} role="region" aria-label={`${head[0]} table`} className="overflow-x-auto rounded-lg border bg-paper">
    <table className="w-full text-sm">
      <thead><tr className="border-b">{head.map((h, i) => <th key={h} scope="col" className={`px-4 py-2.5 font-semibold whitespace-nowrap ${i >= right ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
      <tbody className="divide-y">{children}</tbody>
    </table>
  </div>
);
export const Cell = ({ children, right, code }: { children: ReactNode; right?: boolean; code?: boolean }) => (
  <td className={`px-4 py-2 whitespace-nowrap ${right ? "text-right" : ""} ${code ? "font-code text-[0.92em]" : ""}`}>{children}</td>
);
