-- PulseLake lives in its own schemas, next to other apps in the same Supabase project.
--   pulselake             what the app reads and writes
--   pulselake_private     functions and counters that only the server uses
--   pulselake_partitions  the monthly pieces of event_logs. No role but the owner may touch them directly.
create schema pulselake;
create schema pulselake_private;
create schema pulselake_partitions;

create type pulselake.chart_type      as enum ('TABLE', 'BAR', 'LINE');
create type pulselake.alert_metric    as enum ('ERROR_RATE_PERCENT', 'P99_LATENCY_MS', 'EVENT_COUNT');
create type pulselake.incident_status as enum ('FIRING', 'RESOLVED');

create table pulselake.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  email          text not null check (email = lower(email) and char_length(email) <= 254),
  full_name      text not null check (char_length(full_name) between 1 and 80),
  -- Set only on the shared demo account: when its workspace was last rebuilt.
  demo_seeded_at timestamptz,
  created_at     timestamptz not null default now()
);

create table pulselake.projects (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references pulselake.profiles (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 80),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  retention_days integer not null default 30 check (retention_days in (7, 30, 90)),
  created_at     timestamptz not null default now()
);
create index projects_owner on pulselake.projects (owner_id, created_at);

create table pulselake.api_keys (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references pulselake.projects (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  -- The first characters, so people can tell their keys apart. The key itself is shown once and never stored.
  key_prefix   text not null check (key_prefix ~ '^pl_live_[A-Za-z0-9_-]{4,8}$'),
  key_hash     text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index api_keys_project on pulselake.api_keys (project_id);

-- The event store. Append-only, so rows arrive roughly in time order, which is what both choices below rely on:
-- monthly range partitions, and a BRIN index that stores one small summary per block range instead of one entry per row.
-- project_id has no foreign key: a lookup per inserted row would slow bulk loading. The ingestion API resolves the
-- project from the API key, and a trigger removes the events of a deleted project.
create table pulselake.event_logs (
  id              uuid not null default gen_random_uuid(),
  project_id      uuid not null,
  event_name      text not null check (char_length(event_name) between 1 and 100),
  service         text not null check (char_length(service) between 1 and 100),
  endpoint        text check (char_length(endpoint) <= 300),
  status_code     integer not null default 200 check (status_code between 100 and 599),
  latency_ms      integer not null default 0 check (latency_ms >= 0),
  user_identifier text check (char_length(user_identifier) <= 200),
  metadata        jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 16384),
  occurred_at     timestamptz not null,
  -- PostgreSQL requires the partition key in every unique constraint of a partitioned table.
  primary key (id, occurred_at)
) partition by range (occurred_at);

-- autosummarize covers new blocks between vacuums. A block range without a summary has to be read by every query.
create index idx_event_logs_brin on pulselake.event_logs using brin (project_id, occurred_at) with (pages_per_range = 32, autosummarize = on);
create index idx_event_logs_project_service on pulselake.event_logs (project_id, service, occurred_at desc);

create table pulselake.saved_queries (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references pulselake.projects (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120),
  sql_query  text not null check (char_length(sql_query) between 1 and 20000),
  chart_type pulselake.chart_type not null default 'TABLE',
  created_at timestamptz not null default now()
);
create index saved_queries_project on pulselake.saved_queries (project_id, created_at);

create table pulselake.alert_rules (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references pulselake.projects (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 120),
  metric         pulselake.alert_metric not null,
  threshold      numeric not null check (threshold >= 0),
  window_minutes integer not null default 5 check (window_minutes between 1 and 1440),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (id, project_id)
);
create index alert_rules_project on pulselake.alert_rules (project_id);

create table pulselake.alert_incidents (
  id             uuid primary key default gen_random_uuid(),
  rule_id        uuid not null,
  project_id     uuid not null references pulselake.projects (id) on delete cascade,
  observed_value numeric not null,
  status         pulselake.incident_status not null default 'FIRING',
  triggered_at   timestamptz not null default now(),
  resolved_at    timestamptz,
  -- An incident always belongs to the same project as its rule.
  foreign key (rule_id, project_id) references pulselake.alert_rules (id, project_id) on delete cascade,
  check ((status = 'RESOLVED') = (resolved_at is not null))
);
create index alert_incidents_project_recent on pulselake.alert_incidents (project_id, triggered_at desc);
create index alert_incidents_rule on pulselake.alert_incidents (rule_id, project_id);
-- A rule that keeps firing updates its open incident instead of opening another.
create unique index alert_incidents_one_open on pulselake.alert_incidents (rule_id) where status = 'FIRING';

-- What each retention run removed, for the storage page.
create table pulselake_private.retention_runs (
  id                 bigint generated always as identity primary key,
  ran_at             timestamptz not null default now(),
  dropped_partitions text[] not null,
  dropped_rows       bigint not null,
  deleted_rows       bigint not null,
  reclaimed_bytes    bigint not null
);

-- Fixed-window counters for sign-in endpoints. Keys are hashes, never IP addresses.
create table pulselake_private.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  primary key (key, window_start)
);
