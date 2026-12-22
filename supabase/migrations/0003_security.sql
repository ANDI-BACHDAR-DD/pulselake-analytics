-- Access model, the same shape as the other apps in this Supabase project but with roles of its own:
--   pulselake_app     the server's login role: ingestion, the demo workspace, retention.
--   pulselake_member  no login. The server switches to it (SET LOCAL ROLE) for every query made for a signed-in user,
--                     and row-level security limits it to the projects that person owns.
--   anon, authenticated  Supabase's browser roles get nothing. The schemas are not exposed through the Data API,
--                     and even if they were, these roles have no grants on them.
do $$ begin
  if not exists (select from pg_roles where rolname = 'pulselake_member') then create role pulselake_member nologin; end if;
  if not exists (select from pg_roles where rolname = 'pulselake_app') then create role pulselake_app login noinherit; end if;
end $$;
grant pulselake_member to pulselake_app;

revoke all on schema pulselake, pulselake_private, pulselake_partitions from public;
grant usage on schema pulselake, pulselake_private to pulselake_app, pulselake_member;

create function pulselake_private.uid() returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- The caller's projects as an array. Policies wrap it in a scalar subquery, so PostgreSQL runs it once per statement
-- instead of once per row, and can still use the indexes on project_id.
-- SECURITY DEFINER, so policies on other tables do not run the projects policy again.
create function pulselake_private.my_projects() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from pulselake.projects where owner_id = pulselake_private.uid()
$$;

create function pulselake_private.owns_project(p_project uuid) returns boolean
language sql stable set search_path = '' as $$ select p_project = any (pulselake_private.my_projects()) $$;

-- Counts one hit and says whether the caller is still within the limit.
create function pulselake_private.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language sql security definer set search_path = '' as $$
  insert into pulselake_private.rate_limits as r (key, window_start)
  values (p_key, to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds))
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits <= p_limit;
$$;

alter table pulselake.profiles               enable row level security;
alter table pulselake.projects               enable row level security;
alter table pulselake.api_keys               enable row level security;
alter table pulselake.event_logs             enable row level security;
alter table pulselake.saved_queries          enable row level security;
alter table pulselake.alert_rules            enable row level security;
alter table pulselake.alert_incidents        enable row level security;
alter table pulselake_private.retention_runs enable row level security;
alter table pulselake_private.rate_limits    enable row level security;

-- Signed-in users ----------------------------------------------------------------------------------------------
grant select on pulselake.profiles, pulselake.projects, pulselake.event_logs, pulselake.saved_queries,
  pulselake.alert_rules, pulselake.alert_incidents to pulselake_member;
-- Everything about a key except its hash.
grant select (id, project_id, name, key_prefix, last_used_at, revoked_at, created_at) on pulselake.api_keys to pulselake_member;
grant update (full_name) on pulselake.profiles to pulselake_member;
grant insert, delete, update (name, retention_days) on pulselake.projects to pulselake_member;
-- A key is revoked, never edited or deleted, so its history stays.
grant insert, update (revoked_at) on pulselake.api_keys to pulselake_member;
grant insert, delete, update (title, sql_query, chart_type) on pulselake.saved_queries to pulselake_member;
grant insert, delete, update (name, metric, threshold, window_minutes, is_active) on pulselake.alert_rules to pulselake_member;
-- Events and incidents are read-only for people: events come through the ingestion API, incidents from the alert engine.

create policy own_read on pulselake.profiles for select to pulselake_member using (id = (select pulselake_private.uid()));
create policy own_update on pulselake.profiles for update to pulselake_member
  using (id = (select pulselake_private.uid())) with check (id = (select pulselake_private.uid()));

create policy owner_all on pulselake.projects for all to pulselake_member
  using (owner_id = (select pulselake_private.uid())) with check (owner_id = (select pulselake_private.uid()));

create policy owner_all on pulselake.api_keys for all to pulselake_member
  using (project_id = any ((select pulselake_private.my_projects())::uuid[])) with check (project_id = any ((select pulselake_private.my_projects())::uuid[]));
create policy owner_all on pulselake.saved_queries for all to pulselake_member
  using (project_id = any ((select pulselake_private.my_projects())::uuid[])) with check (project_id = any ((select pulselake_private.my_projects())::uuid[]));
create policy owner_all on pulselake.alert_rules for all to pulselake_member
  using (project_id = any ((select pulselake_private.my_projects())::uuid[])) with check (project_id = any ((select pulselake_private.my_projects())::uuid[]));
create policy owner_read on pulselake.event_logs for select to pulselake_member
  using (project_id = any ((select pulselake_private.my_projects())::uuid[]));
create policy owner_read on pulselake.alert_incidents for select to pulselake_member
  using (project_id = any ((select pulselake_private.my_projects())::uuid[]));

-- The server --------------------------------------------------------------------------------------------------
grant select, insert, update, delete on pulselake.profiles, pulselake.projects, pulselake.api_keys, pulselake.saved_queries,
  pulselake.alert_rules, pulselake.alert_incidents to pulselake_app;
-- Append-only for the server too: stored events are never edited.
grant select, insert, delete on pulselake.event_logs to pulselake_app;
grant select on pulselake_private.retention_runs to pulselake_app;

create policy server_all on pulselake.profiles        for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.projects        for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.api_keys        for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.event_logs      for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.saved_queries   for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.alert_rules     for all to pulselake_app using (true) with check (true);
create policy server_all on pulselake.alert_incidents for all to pulselake_app using (true) with check (true);
create policy server_read on pulselake_private.retention_runs for select to pulselake_app using (true);

-- Accounts ----------------------------------------------------------------------------------------------------
-- PulseLake shares Supabase Auth with other apps, so it adds no sign-up trigger. The profile is made on the first
-- visit to the dashboard, by this function.
create function pulselake_private.ensure_profile(p_user uuid, p_email text, p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into pulselake.profiles (id, email, full_name)
  values (p_user, lower(p_email), left(coalesce(nullif(trim(p_name), ''), split_part(p_email, '@', 1)), 80))
  on conflict (id) do nothing;
$$;

-- Everyone who presses the demo button shares one account. Without this, a visitor could change its password or
-- email and lock out the next one.
create function pulselake_private.protect_demo_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(old.raw_app_meta_data ->> 'app', '') = 'pulselake' and coalesce(old.raw_app_meta_data ->> 'demo', '') = 'true' and (
       new.encrypted_password is distinct from old.encrypted_password
    or new.email              is distinct from old.email
    or coalesce(new.email_change, '') <> ''
    or coalesce(new.phone_change, '') <> '') then
    raise exception 'The demo account cannot be changed';
  end if;
  return new;
end $$;
create trigger pulselake_protect_demo_user before update on auth.users
  for each row execute function pulselake_private.protect_demo_user();

-- Functions are executable by everyone unless told otherwise.
revoke execute on all functions in schema pulselake_private from public;
grant execute on function pulselake_private.uid(), pulselake_private.my_projects(), pulselake_private.owns_project(uuid),
  pulselake_private.partition_stats(uuid) to pulselake_app, pulselake_member;
grant execute on function pulselake_private.hit_rate_limit(text, integer, integer), pulselake_private.ensure_profile(uuid, text, text),
  pulselake_private.ensure_partitions(integer), pulselake_private.run_retention(boolean, timestamptz) to pulselake_app;
grant usage on schema pulselake_private to supabase_auth_admin;
grant execute on function pulselake_private.protect_demo_user() to supabase_auth_admin;
