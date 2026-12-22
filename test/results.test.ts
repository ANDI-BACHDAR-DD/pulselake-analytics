import { describe, expect, it } from "vitest";
import { chartable, formatTime, MAX_BARS, points, suggestChart, timeTicks } from "@/lib/sql/chart";
import { toCsv, toJson } from "@/lib/sql/export";
import { PRESET_QUERIES } from "@/lib/demo/data";
import { formatSql } from "@/lib/sql/format";
import { lineAt } from "@/lib/sql/studio";
import type { Cell, Column, ColumnKind } from "@/lib/sql/types";

const columns = (...kinds: ColumnKind[]): Column[] => kinds.map((kind, i) => ({ name: `c${i}`, kind }));

describe("choosing a chart", () => {
  it("draws numbers over time as a line and a ranking as bars", () => {
    expect(suggestChart(columns("time", "number", "number"), 72)).toBe("LINE");
    expect(suggestChart(columns("text", "number"), 7)).toBe("BAR");
    expect(suggestChart(columns("text", "number"), 500)).toBe("TABLE");
    expect(suggestChart(columns("time", "text", "text", "number"), 20)).toBe("TABLE");
    expect(suggestChart(columns("number"), 1)).toBe("TABLE");
  });
  it("offers only what the columns allow", () => {
    expect(chartable(columns("text", "json"))).toBeNull();
    expect(chartable(columns("number"))).toBeNull();
    expect(chartable(columns("text", "number", "number"))).toEqual({ axis: 0, measures: [1, 2], canLine: false });
    expect(chartable(columns("number", "number"))).toEqual({ axis: 0, measures: [1], canLine: true });
    expect(chartable(columns("text", "number", "time"))).toEqual({ axis: 2, measures: [1], canLine: true });
  });
  it("puts a line in time order, keeps bars in query order, and leaves gaps for missing values", () => {
    const rows: Cell[][] = [["2026-01-02T00:00:00+00:00", "2"], ["2026-01-01T00:00:00+00:00", null], [null, "9"]];
    expect(points(columns("time", "number"), rows, 0, 1, "LINE").map((p) => p.y)).toEqual([null, 2]);
    expect(points(columns("time", "number"), rows, 0, 1, "BAR").map((p) => p.x)).toEqual(["2026-01-02", "2026-01-01", "(empty)"]);
    expect(points(columns("text", "number"), Array.from({ length: 99 }, () => ["a", "NaN"]), 0, 1, "BAR")).toHaveLength(MAX_BARS);
  });
  it("labels a time axis with round moments that never repeat", () => {
    const iso = (from: string, to: string) => { const { ticks, daily } = timeTicks(Date.parse(from), Date.parse(to)); return [daily, ...ticks.map((t) => new Date(t).toISOString().slice(5, 16))]; };
    expect(iso("2026-12-19T10:00Z", "2026-12-22T09:00Z")).toEqual([true, "12-20T00:00", "12-21T00:00", "12-22T00:00"]);
    expect(iso("2026-12-19T10:20Z", "2026-12-20T09:00Z")).toEqual([false, "12-19T12:00", "12-19T18:00", "12-20T00:00", "12-20T06:00"]);
    expect(iso("2026-12-15T10:00Z", "2026-12-22T09:00Z")).toEqual([true, ...[16, 17, 18, 19, 20, 21, 22].map((d) => `12-${d}T00:00`)]);
    expect(timeTicks(0, 0).ticks).toEqual([0]);
  });
  it("shortens times without changing them", () => {
    expect(["2026-12-22T09:49:38.123+00:00", "2026-12-22T00:00:00+00:00", "2026-12-22"].map(formatTime)).toEqual(["2026-12-22 09:49:38", "2026-12-22", "2026-12-22"]);
  });
});

describe("export", () => {
  it("writes CSV that spreadsheets read as data, not as formulas", () => {
    const cols: Column[] = [{ name: "name", kind: "text" }, { name: "total, net", kind: "number" }];
    expect(toCsv(cols, [['say "hi"', "-5"], ["=HYPERLINK(\"http://evil.example\")", "1.50"], [null, null], ["two\nlines", "0"]]))
      .toBe('name,"total, net"\r\n"say ""hi""",-5\r\n"\'=HYPERLINK(""http://evil.example"")",1.50\r\n,\r\n"two\nlines",0\r\n');
  });
  it("writes JSON with real types and loses no digits or columns", () => {
    const cols: Column[] = [{ name: "n", kind: "number" }, { name: "n", kind: "number" }, { name: "ok", kind: "boolean" }, { name: "meta", kind: "json" }, { name: "x", kind: "number" }];
    expect(JSON.parse(toJson(cols, [["12.5", "9007199254740993", "false", '{"a":[1]}', "NaN"], [null, "3", null, null, "0"]]))).toEqual([
      { n: 12.5, n_2: "9007199254740993", ok: false, meta: { a: [1] }, x: "NaN" }, { n: null, n_2: 3, ok: null, meta: null, x: 0 },
    ]);
  });
});

it("points at the line on screen, counting blank lines above the query", () => {
  expect(lineAt("\n\nselect 1,\n  nope", 13)).toBe(4);
  expect(lineAt("select nope", 8)).toBe(1);
});

describe("formatting a query the AI wrote on one line", () => {
  const words = (sql: string) => sql.replace(/\s+/g, "");
  it("breaks at clauses and columns, but not inside strings or function calls", () => {
    const sql = "SELECT metadata->>'region' AS region, round(100.0 * count(*) FILTER (WHERE status_code >= 500) / count(*), 1) AS rate FROM event_logs LEFT JOIN x USING (id) WHERE note = 'from a, where b' GROUP BY 1 ORDER BY rate DESC";
    expect(formatSql(sql).split("\n")).toEqual([
      "SELECT metadata->>'region' AS region,", "       round(100.0 * count(*) FILTER (WHERE status_code >= 500) / count(*), 1) AS rate",
      "FROM event_logs", "LEFT JOIN x USING (id)", "WHERE note = 'from a, where b'", "GROUP BY 1", "ORDER BY rate DESC",
    ]);
  });
  it("indents subqueries and changes nothing but white space", () => {
    const sql = "WITH a AS (SELECT service, count(*) AS n FROM event_logs GROUP BY service) SELECT a.service, (SELECT max(n) FROM a) AS top, extract(hour FROM now()) AS h FROM a WHERE EXISTS (SELECT 1 FROM a) LIMIT 5";
    const formatted = formatSql(sql);
    expect(words(formatted)).toBe(words(sql));
    expect(formatted).toContain("WITH a AS (\n  SELECT service,\n         count(*) AS n\n  FROM event_logs");
    expect(formatted).toContain("\n       extract(hour FROM now()) AS h\nFROM a");
    for (const { sqlQuery } of PRESET_QUERIES) expect(formatSql(sqlQuery)).toBe(sqlQuery);
  });
});
