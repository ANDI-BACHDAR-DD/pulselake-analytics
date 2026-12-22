-- SQL Studio runs text that a person typed, so what it may reach is decided here and not by the parser in front of it.
--
--   pulselake_reader   no login, and one privilege: SELECT on event_logs, limited by row-level security to one project.
--   open_sandbox()     run by the server first. Writes down which project this transaction may read.
--   sandbox_project()  what the policy asks. It looks the project up by transaction id, so it cannot be changed with
--                      set_config(), which any SELECT may call.
--   run_sandboxed()    runs the query as pulselake_reader. Inside a SECURITY DEFINER function PostgreSQL refuses to
--                      change role, so set_config('role', …) does not lead back to the server's own role either.
--
-- The server makes the transaction read-only before it runs the query, and always rolls it back. That removes the row
-- written by open_sandbox(), and undoes any setting the query changed on a connection that other requests will reuse.
do $$ begin
  if not exists (select from pg_roles where rolname = 'pulselake_reader') then create role pulselake_reader nologin noinherit; end if;
end $$;
grant pulselake_reader to pulselake_app;

create unlogged table pulselake_private.sandbox_sessions (
  xid        xid8 primary key,
  project_id uuid not null
);
alter table pulselake_private.sandbox_sessions enable row level security;

create function pulselake_private.open_sandbox(p_user uuid, p_project uuid) returns boolean
language sql security definer set search_path = '' as $$
  insert into pulselake_private.sandbox_sessions (xid, project_id)
  select pg_catalog.pg_current_xact_id(), id from pulselake.projects where id = p_project and owner_id = p_user
  returning true
$$;

create function pulselake_private.sandbox_project() returns uuid
language sql stable security definer set search_path = '' as $$
  select project_id from pulselake_private.sandbox_sessions where xid = pg_catalog.pg_current_xact_id_if_assigned()
$$;

grant usage on schema pulselake, pulselake_private to pulselake_reader;
grant select on pulselake.event_logs to pulselake_reader;
create policy sandbox_read on pulselake.event_logs for select to pulselake_reader
  using (project_id = (select pulselake_private.sandbox_project()));

-- One row per result row, as a JSON array of texts, so a bigint or a numeric keeps every digit.
-- A row whose cells are null means "there was more".
create function pulselake_private.run_sandboxed(p_sql text, p_max_rows integer, p_max_bytes integer, p_max_cost float8)
returns table (cells json)
language plpgsql security definer set search_path = pg_catalog, pulselake, pg_temp as $$
declare
  v_plan  json;
  v_row   record;
  v_rows  integer := 0;
  v_bytes bigint  := 0;
begin
  -- The timeout stops a query that takes too long. This stops one that would fill the disk with temporary files first.
  execute 'explain (format json) ' || p_sql into v_plan;
  if (v_plan -> 0 -> 'Plan' ->> 'Total Cost')::float8 > p_max_cost then
    raise exception 'query is too expensive' using errcode = 'PL001';
  end if;

  for v_row in execute p_sql loop
    select coalesce(json_agg(j.value order by j.n), '[]') into cells
      from json_each_text(row_to_json(v_row)) with ordinality as j (key, value, n);
    v_rows  := v_rows + 1;
    v_bytes := v_bytes + octet_length(cells::text);
    if v_rows > p_max_rows or v_bytes > p_max_bytes then
      cells := null;
      return next;
      return;
    end if;
    return next;
  end loop;
end $$;

revoke execute on function pulselake_private.open_sandbox(uuid, uuid), pulselake_private.sandbox_project(),
  pulselake_private.run_sandboxed(text, integer, integer, float8) from public;
grant execute on function pulselake_private.open_sandbox(uuid, uuid) to pulselake_app;
grant execute on function pulselake_private.sandbox_project() to pulselake_reader;

-- Handing the function to pulselake_reader needs, for a moment, membership of that role and CREATE on the schema.
grant pulselake_reader to current_user with set true, inherit false;
grant create on schema pulselake_private to pulselake_reader;
alter function pulselake_private.run_sandboxed(text, integer, integer, float8) owner to pulselake_reader;
revoke create on schema pulselake_private from pulselake_reader;
revoke pulselake_reader from current_user;
