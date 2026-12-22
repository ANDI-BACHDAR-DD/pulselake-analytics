/** What a column holds, as far as showing and charting it goes. */
export type ColumnKind = "number" | "time" | "boolean" | "json" | "text";
export type Column = { name: string; kind: ColumnKind };
/** Cells are text exactly as PostgreSQL wrote them, so large numbers keep every digit. */
export type Cell = string | null;
export type QueryResult = { columns: Column[]; rows: Cell[][]; truncated: boolean; ms: number };
export type QueryFailure = { message: string; hint?: string; line?: number };
export type ChartType = "TABLE" | "BAR" | "LINE";
