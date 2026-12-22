import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { batchSchema } from "@/lib/ingest/schema";
import { guessMapping, readTime, toEvents } from "@/lib/import/map";
import { parseCsv, parseFile, parseJson } from "@/lib/import/parse";

const fixed = { event_name: "imported_event", service: "import" };
const now = new Date("2026-12-22T09:00:00Z");

describe("reading files", () => {
  it("reads quoted CSV with separators, quotes and line breaks inside values", () => {
    expect(parseCsv('\uFEFFname,note\r\n"a, b","say ""hi""\nthere"\r\n\r\nc,\r\n')).toEqual({
      columns: ["name", "note"], rows: [{ name: "a, b", note: 'say "hi"\nthere' }, { name: "c", note: "" }],
    });
  });
  it("recognises semicolons and tabs", () => {
    expect(parseCsv("a;b\n1,5;2").rows).toEqual([{ a: "1,5", b: "2" }]);
    expect(parseCsv("a\tb\n1\t2").rows).toEqual([{ a: "1", b: "2" }]);
  });
  it("reads an array, an events object and one object per line", () => {
    for (const text of ['[{"a":1},{"b":2}]', '{"events":[{"a":1},{"b":2}]}', '{"a":1}\n{"b":2}\n']) expect(parseJson(text)).toEqual({ columns: ["a", "b"], rows: [{ a: 1 }, { b: 2 }] });
  });
  it("explains what is wrong with a file", () => {
    expect(() => parseCsv("a,b")).toThrow("header row and at least one row");
    expect(() => parseCsv("a,a\n1,2")).toThrow("same name");
    expect(() => parseCsv('a\n"open')).toThrow("never closed");
    expect(() => parseJson("{oops")).toThrow("not valid JSON");
    expect(() => parseJson("[1, 2]")).toThrow("array of objects");
    expect(() => parseFile("x.csv", `a\n${"1\n".repeat(5_001)}`)).toThrow("5,001 rows");
  });
});

describe("mapping columns", () => {
  it("guesses common names and never uses a column twice", () => {
    expect(guessMapping(["Timestamp", "Event Type", "duration_ms", "HTTP-Status", "path", "name", "colour"])).toEqual({
      event_name: "Event Type", service: "", occurred_at: "Timestamp", endpoint: "path", status_code: "HTTP-Status", latency_ms: "duration_ms", user_id: "",
    });
  });
  it("reads ISO times, Unix seconds and milliseconds, and takes times without a zone as UTC", () => {
    const at = Date.parse("2026-12-22T08:00:00Z");
    for (const value of ["2026-12-22T08:00:00Z", "2026-12-22 08:00:00", "2026-12-22T15:00:00+07:00", at, at / 1000, String(at / 1000)]) expect(readTime(value)).toBe(at);
    expect(readTime("soon")).toBeNaN();
  });
  it("produces events the ingestion API accepts, with unmapped columns in metadata", () => {
    const table = parseCsv("time,event,latency,plan,seats\n2020-01-01T00:00:00Z,signup,12.6,pro,5\n2020-01-01T01:00:00Z,login,,free,\n");
    const events = toEvents(table, guessMapping(table.columns), fixed, now.getTime());
    const rows = batchSchema(30, now).parse(events);
    expect(rows[0]).toMatchObject({ event_name: "signup", service: "import", latency_ms: 13, metadata: { plan: "pro", seats: 5 }, occurred_at: "2026-12-22T08:00:00.000Z" });
    expect(rows[1]).toMatchObject({ event_name: "login", latency_ms: 0, metadata: { plan: "free" }, occurred_at: "2026-12-22T09:00:00.000Z" });
    // Without moving the times, a sample from 2020 is too old to keep.
    expect(batchSchema(30, now).safeParse(toEvents(table, guessMapping(table.columns), fixed)).success).toBe(false);
  });
  it("flags unreadable values instead of guessing", () => {
    const table = parseCsv("event,service,time,status\nx,y,soon,abc\n");
    const result = batchSchema(30, now).safeParse(toEvents(table, guessMapping(table.columns), fixed, now.getTime()));
    expect(result.error?.issues.map((i) => i.path[2])).toEqual(["status_code", "occurred_at"]);
  });
});

it("ships a sample that imports completely", () => {
  const table = parseFile("clickstream.csv", readFileSync("public/samples/clickstream.csv", "utf8"));
  expect(table.rows).toHaveLength(400);
  expect(batchSchema(7, now).parse(toEvents(table, guessMapping(table.columns), fixed, now.getTime()))).toHaveLength(400);
});
