import { describe, expect, it } from "vitest";
import { PRESET_QUERIES } from "@/lib/demo/data";
import { checkSql, SqlRefused } from "@/lib/sql/guard";

const refusal = (sql: string): string => {
  try {
    checkSql(sql);
  } catch (error) {
    if (error instanceof SqlRefused) return error.code;
    throw error;
  }
  return "ACCEPTED";
};

describe("queries an analyst writes", () => {
  it.each(PRESET_QUERIES.map((p) => [p.title, p.sqlQuery]))("accepts the preset %s unchanged", (_, sql) => {
    expect(checkSql(sql)).toBe(sql);
  });
  it.each([
    "SELECT * FROM EVENT_LOGS LIMIT 5;",
    "select e.service, count(*) from pulselake.event_logs e group by 1 having count(*) > 1 order by 2 desc limit 5 offset 2",
    "select extract(hour from occurred_at) as hour, metadata#>>'{a,b}' from event_logs",
    "select case when latency_ms > 1 then 'slow' else 'fast' end, count(*) over (partition by service order by occurred_at rows between 1 preceding and current row) from event_logs",
    "select percentile_cont(array[0.5, 0.95]) within group (order by latency_ms) from event_logs",
    "select kv.key, count(*) from event_logs cross join lateral jsonb_each_text(metadata) as kv(key, value) group by 1",
    "select h, count(e.id) from generate_series(now() - interval '1 day', now(), interval '1 hour') h left join event_logs e on date_trunc('hour', e.occurred_at) = h group by h",
    "select lag(latency_ms) over w from event_logs window w as (order by occurred_at)",
    "with a as (select service from event_logs), b as (select * from a) select * from b where exists (select 1 from a)",
    "select distinct on (service) service, latency_ms from event_logs order by service, latency_ms desc",
    "select (metadata->>'amount')::numeric(12,2) from event_logs where status_code = any(array[500, 502]) and not (latency_ms < 5)",
    "select service from event_logs union all select 'x'",
    "select 'drop table projects; -- just text' as note -- a comment; with a semicolon",
  ])("accepts %s", (sql) => expect(refusal(sql)).toBe("ACCEPTED"));
});

describe("anything that is not a SELECT", () => {
  it.each([
    "drop table event_logs", "delete from event_logs", "update event_logs set latency_ms = 0", "insert into event_logs (service) values ('x')",
    "alter table event_logs add column x int", "truncate event_logs", "create table t (id int)",
    "select * into copy_of_logs from event_logs",
  ])("refuses %s", (sql) => expect(refusal(sql)).toBe("NOT_SELECT"));

  it.each([
    "grant select on event_logs to public", "copy event_logs to program 'curl evil.example'", "do 'begin end'", "vacuum",
    "set role pulselake_app", "with gone as (delete from event_logs returning *) select * from gone",
    "select * from event_logs for update", "explain analyze delete from event_logs", "", "   ;  ", "-- nothing",
  ])("refuses %j", (sql) => expect(refusal(sql)).not.toBe("ACCEPTED"));

  it("refuses a second statement, however it is hidden", () => {
    for (const sql of ["select 1; drop table projects", "select 1;select 2", "select 'a'; -- '\n delete from event_logs", "select 1 /* ; */ ; commit"]) expect(refusal(sql)).not.toBe("ACCEPTED");
  });
});

describe("reaching other data", () => {
  it.each([
    "select * from projects", "select * from pulselake.api_keys", "select * from pulselake_partitions.event_logs_default", "select * from auth.users",
    "select * from pg_catalog.pg_roles", "select * from pg_stat_activity", "select * from information_schema.tables",
    "select (select email from profiles limit 1)", "select 1 from event_logs where exists (select 1 from api_keys)",
    "select * from event_logs join projects on true", "select 1 union select 1 from projects", "select count(*) filter (where 1 in (select 1 from projects)) from event_logs",
    // A WITH name counts only where it is visible. Outside, the same name is the system table.
    "select * from (with pg_roles as (select 1) select * from pg_roles) a, pg_roles",
    "with pg_roles as (select * from pg_roles) select * from pg_roles",
  ])("refuses %s", (sql) => expect(refusal(sql)).toBe("TABLE_NOT_ALLOWED"));
});

describe("functions", () => {
  it.each([
    "select pg_sleep(60)", "select pg_catalog.pg_sleep(60)", 'select "pg_sleep"(60)', "select PG_SLEEP(60)",
    "select set_config('role', 'pulselake_app', false)", "select current_setting('app.user_id')", "select query_to_xml('select * from pulselake.api_keys', true, true, '')",
    "select pg_read_file('/etc/passwd')", "select repeat('x', 1000000000)", "select lpad('x', 1000000000)", "select pg_terminate_backend(1)",
    "select pulselake_private.sandbox_project()", "select pulselake_private.run_sandboxed('select 1', 1, 1, 1)", "select dblink('host=evil.example', 'select 1')",
    "select * from pg_ls_dir('.')", "select * from event_logs, lateral pg_sleep(1)", "select count(*) from event_logs order by pg_sleep(1)",
    "select sum(latency_ms) over (order by pg_sleep(1)) from event_logs", "select case when pg_sleep(1) is null then 1 end", "select * from event_logs limit (select pg_sleep(1))",
  ])("refuses %s", (sql) => expect(refusal(sql)).toBe("FUNCTION_NOT_ALLOWED"));
});

describe("text the parser and PostgreSQL could read differently", () => {
  it.each(["select $$x$$", "select $tag$ ' $tag$", "select E'\\'; drop table projects; --'", "select U&'\\0061'", "select 1 /* a /* b */ c */", "select 'a\0b'"])("refuses %j", (sql) => {
    expect(refusal(sql)).toBe("SQL_REFUSED");
  });
  it("refuses recursion, very long and very deep queries", () => {
    expect(refusal("with recursive t as (select 1 as n union all select n + 1 from t) select * from t")).toBe("SQL_REFUSED");
    expect(refusal(`select '${"x".repeat(10_001)}'`)).toBe("SQL_REFUSED");
    expect(refusal(`select ${"(".repeat(200)}1${")".repeat(200)}`)).toBe("SQL_REFUSED");
  });
  it("refuses conversions that look things up in the catalog", () => {
    expect(refusal("select 'pulselake.api_keys'::regclass")).toBe("TYPE_NOT_ALLOWED");
  });
});
