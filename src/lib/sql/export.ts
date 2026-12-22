import type { Cell, Column } from "./types";

/**
 * A spreadsheet runs a text cell that starts with one of these as a formula. Events come from outside, so a text
 * column can hold anything; a leading apostrophe makes the spreadsheet show it as text.
 */
const FORMULA = /^[=+\-@\t\r]/;
const quote = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export function toCsv(columns: Column[], rows: Cell[][]): string {
  const cell = (value: Cell, column: Column | undefined) => (value === null ? "" : quote(column?.kind === "number" || !FORMULA.test(value) ? value : `'${value}`));
  const header: Column = { name: "", kind: "text" };
  return [columns.map((c) => cell(c.name, header)), ...rows.map((row) => row.map((v, i) => cell(v, columns[i])))].map((line) => line.join(",")).join("\r\n") + "\r\n";
}

export function toJson(columns: Column[], rows: Cell[][]): string {
  const names = uniqueNames(columns);
  const value = (cell: Cell, column: Column): unknown => {
    if (cell === null) return null;
    if (column.kind === "boolean") return cell === "true";
    if (column.kind === "json") return JSON.parse(cell);
    // A number JavaScript cannot hold exactly stays text, so no digit is lost.
    if (column.kind === "number" && Number.isFinite(Number(cell)) && (!/^-?\d+$/.test(cell) || Number.isSafeInteger(Number(cell)))) return Number(cell);
    return cell;
  };
  return JSON.stringify(rows.map((row) => Object.fromEntries(columns.map((c, i) => [names[i]!, value(row[i] ?? null, c)]))), null, 2) + "\n";
}

/** SQL allows two columns with one name. An object does not, so the second becomes "name_2". */
function uniqueNames(columns: Column[]): string[] {
  const used = new Set<string>();
  return columns.map(({ name }) => {
    let unique = name;
    for (let n = 2; used.has(unique); n += 1) unique = `${name}_${n}`;
    used.add(unique);
    return unique;
  });
}
