-- The few parts of Supabase the migrations rely on, for plain PostgreSQL in tests and CI.
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'supabase_auth_admin'] loop
    if not exists (select from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
create schema if not exists extensions;
create schema if not exists auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique, encrypted_password text default '', phone_change text default '', email_change text default '',
  raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}'
);

-- Supabase Auth reads the user from the request's JWT claims; tests set them with set_config().
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;

