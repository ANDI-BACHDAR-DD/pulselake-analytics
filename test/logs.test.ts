import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOverview } from "@/lib/overview";
import { findLogs, PAGE_SIZE } from "@/lib/logs";
import { filterSchema, logsHref } from "@/lib/logs-filter";
import { parseRange } from "@/lib/ranges";
import { admin, createProject, event, signUp, store } from "./support/fixtures";

let ana: string;
let project: string;
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
const find = (params: Record<string, string>) => findLogs(ana, project, filterSchema.parse(params));
const names = async (params: Record<string, string>) => (await find(params)).entries.map((e) => e.eventName).sort();

beforeAll(async () => {
  ana = (await signUp()).id;
  project = await createProject(ana);
  await store(project, [
    event(ago(5), { event_name: "fast", service: "cart" }),
    event(ago(30), { event_name: "slow", latency_ms: 2500, user_identifier: "usr_slow" }),
    event(ago(90), { event_name: "refused", status_code: 404, endpoint: "GET /100%_sure" }),
    event(ago(600), { event_name: "failed", status_code: 502, metadata: { provider: "northpay", nested: { deep: true } } }),
    event(ago(20 * 1440), { event_name: "old" }),
  ]);
});
afterAll(() => admin.end());

describe("filters", () => {
  it("shows the last 7 days, newest first, unless asked for more", async () => {
    expect((await find({})).entries.map((e) => e.eventName)).toEqual(["fast", "slow", "refused", "failed"]);
    expect(await names({ period: "all" })).toContain("old");
    expect(await names({ period: "1h" })).toEqual(["fast", "slow"]);
  });
  it("filters by service, status and latency, together", async () => {
    expect(await names({ service: "cart" })).toEqual(["fast"]);
    expect(await names({ status: "ok" })).toEqual(["fast", "slow"]);
    expect(await names({ status: "4xx" })).toEqual(["refused"]);
    expect(await names({ status: "5xx" })).toEqual(["failed"]);
    expect(await names({ slower: "2500" })).toEqual(["slow"]);
    expect(await names({ slower: "2500", status: "5xx" })).toEqual([]);
  });
  it("searches names, endpoints, users and metadata, and treats wildcards as text", async () => {
    expect(await names({ q: "NORTHPAY" })).toEqual(["failed"]);
    expect(await names({ q: "usr_slow" })).toEqual(["slow"]);
    expect(await names({ q: "100%_sure" })).toEqual(["refused"]);
    expect(await names({ q: "%" })).toEqual(["refused"]);
    expect(await names({ q: "' or 1=1 --" })).toEqual([]);
  });
  it("ignores parameters that make no sense", () => {
    expect(filterSchema.parse({ status: "999", slower: "-5", period: "year", before: "x'; drop table", q: ["a", "b"], service: "" })).toEqual({});
  });
  it("shows nobody else's events", async () => {
    const ben = (await signUp()).id;
    expect(await findLogs(ben, project, { period: "all" })).toEqual({ entries: [], next: null, services: [] });
  });
});

describe("pages", () => {
  it("walks through every event once, also when many share a moment", async () => {
    const busy = await createProject(ana);
    const moment = ago(3);
    await store(busy, Array.from({ length: 2 * PAGE_SIZE + 30 }, (_, i) => event(i % 3 ? moment : ago(4))));
    const seen: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      const { entries, next } = await findLogs(ana, busy, filterSchema.parse({ before }));
      seen.push(...entries.map((e) => e.id));
      if (!next) break;
      before = next;
    }
    expect(seen).toHaveLength(2 * PAGE_SIZE + 30);
    expect(new Set(seen).size).toBe(seen.length);
  });
  it("keeps filters in the address and starts over when one changes", () => {
    expect(logsHref({ q: "a b", status: "5xx", before: "x" })).toBe("/dashboard/logs?q=a+b&status=5xx");
    expect(logsHref({})).toBe("/dashboard/logs");
  });
});

describe("the overview's periods", () => {
  it.each([["1h", 30, 2], ["24h", 48, 4], ["7d", 42, 4]] as const)("%s has %i buckets and counts %i events", async (range, buckets, events) => {
    const overview = await loadOverview(ana, project, range);
    expect(overview.buckets).toHaveLength(buckets);
    expect(overview.totals.events).toBe(events);
    expect(overview.buckets.reduce((n, b) => n + b.events, 0)).toBe(events);
  });
  it("separates refused from failed", async () => {
    const { buckets } = await loadOverview(ana, project, "24h");
    expect([buckets.reduce((n, b) => n + b.refused, 0), buckets.reduce((n, b) => n + b.errors, 0)]).toEqual([1, 1]);
  });
  it("falls back to 7 days", () => {
    expect(["1h", "24h", "90d", "toString", undefined, ["1h"]].map((v) => parseRange(v as string))).toEqual(["1h", "24h", "7d", "7d", "7d", "7d"]);
  });
});
