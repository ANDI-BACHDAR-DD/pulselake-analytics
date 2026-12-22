/** Turns a CSV or JSON file into rows of named values. Runs in the browser, so a file never leaves it before the preview. */
export type Table = { columns: string[]; rows: Record<string, unknown>[] };

export const MAX_FILE_BYTES = 2_000_000;
export const MAX_ROWS = 5_000;

/** RFC 4180: quoted fields may hold separators, line breaks and doubled quotes. Accepts comma, semicolon or tab. */
export function parseCsv(text: string): Table {
  const source = text.replace(/^\uFEFF/, "");
  const firstLine = source.slice(0, source.search(/\r|\n|$/));
  const count = (separator: string) => firstLine.split(separator).length;
  const separator = [",", ";", "\t"].reduce((best, s) => (count(s) > count(best) ? s : best));

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  const endRecord = () => {
    record.push(field);
    field = "";
    // A blank line is one empty field.
    if (record.length > 1 || record[0] !== "") records.push(record);
    record = [];
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = false;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === separator) { record.push(field); field = ""; }
    else if (char === "\n" || char === "\r") { if (char === "\r" && source[i + 1] === "\n") i += 1; endRecord(); }
    else field += char;
  }
  if (quoted) throw new Error("A quoted value is never closed. Check the file for a missing quotation mark.");
  if (field !== "" || record.length > 0) endRecord();

  const [header, ...body] = records;
  if (!header || body.length === 0) throw new Error("The file needs a header row and at least one row of data.");
  const columns = header.map((name, i) => name.trim() || `column_${i + 1}`);
  if (new Set(columns).size !== columns.length) throw new Error("Two columns have the same name. Rename one of them.");
  return { columns, rows: body.map((values) => Object.fromEntries(columns.map((name, i) => [name, values[i] ?? ""]))) };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** An array of objects, { "events": [...] }, or one object per line. */
export function parseJson(text: string): Table {
  const read = (): unknown => {
    try {
      return JSON.parse(text);
    } catch (error) {
      const lines = text.split(/\r?\n/).filter((line) => line.trim());
      if (lines.length < 2) throw error;
      return lines.map((line) => JSON.parse(line) as unknown);
    }
  };
  let value: unknown;
  try {
    value = read();
  } catch {
    throw new Error("This is not valid JSON. Use an array of objects, or one object per line.");
  }
  const list = isObject(value) && Array.isArray(value.events) ? value.events : value;
  if (!Array.isArray(list) || list.length === 0 || !list.every(isObject)) throw new Error("The file needs an array of objects with at least one entry.");
  return { columns: [...new Set(list.flatMap((row) => Object.keys(row)))], rows: list };
}

export function parseFile(name: string, text: string): Table {
  const table = /\.(json|jsonl|ndjson)$/i.test(name) ? parseJson(text) : parseCsv(text);
  if (table.rows.length > MAX_ROWS) throw new Error(`The file has ${table.rows.length.toLocaleString("en-US")} rows. Import at most ${MAX_ROWS.toLocaleString("en-US")} at a time.`);
  return table;
}
