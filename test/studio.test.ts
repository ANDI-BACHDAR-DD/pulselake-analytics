import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteQuery, execute, listQueries, saveQuery } from "@/lib/sql/studio";
import { admin, createProject, event, signUp, store } from "./support/fixtures";

let ana: string;
let ben: string;
let project: string;
const GOOD = { title: "Per service", sql: "select service from event_logs;", chartType: "BAR" as const };
beforeAll(async () => {
  [ana, ben] = [(await signUp()).id, (await signUp()).id];
  project = await createProject(ana);
  await store(project, [event(new Date())]);
});
afterAll(() => admin.end());

describe("saved queries", () => {
  it("saves, lists and deletes, only for the owner", async () => {
    const id = await saveQuery(ana, project, GOOD);
    expect(await listQueries(ana, project)).toEqual([{ id, title: "Per service", sql: "select service from event_logs", chartType: "BAR" }]);
    expect(await listQueries(ben, project)).toEqual([]);
    await expect(saveQuery(ben, project, GOOD)).rejects.toMatchObject({ status: 404 });
    await deleteQuery(ben, id);
    expect(await listQueries(ana, project)).toHaveLength(1);
    await deleteQuery(ana, id);
    expect(await listQueries(ana, project)).toEqual([]);
  });
  it("does not save a query that could never run, or more than the limit", async () => {
    expect(() => saveQuery(ana, project, { ...GOOD, sql: "drop table event_logs" })).toThrow("read-only");
    for (let i = 0; i < 50; i += 1) await saveQuery(ana, project, GOOD);
    await expect(saveQuery(ana, project, GOOD)).rejects.toMatchObject({ code: "LIMIT" });
  });
});

describe("running from the page", () => {
  it("answers with rows, or with a reason and a line", async () => {
    expect(await execute(ana, project, "select count(*) as n from event_logs", "1.1.1.1")).toMatchObject({ ok: true, result: { rows: [["1"]], columns: [{ name: "n", kind: "number" }] } });
    expect(await execute(ana, project, "\nselect\n  nope from event_logs", "1.1.1.1")).toEqual({ ok: false, failure: { message: 'Column "nope" does not exist.', line: 3 } });
  });
  it("limits how often one address may run queries", async () => {
    const outcomes = [];
    for (let i = 0; i < 65; i += 1) outcomes.push(await execute(ana, project, "select 1", "2.2.2.2"));
    // The window is a clock minute, so a run that crosses into the next one is allowed a few more.
    expect(outcomes.slice(0, 60).every((o) => o.ok)).toBe(true);
    expect(outcomes.at(-1)).toMatchObject({ ok: false, failure: { message: expect.stringContaining("Too many requests") } });
  });
});
