-- Partition management. These functions run as the owner of event_logs, because creating and dropping partitions
-- needs ownership, and the app's own role is deliberately not the owner.

-- Every partition with its bounds, read from the catalog instead of guessed from the name.
create function pulselake_private.partitions()
returns table (partition_name text, relid oid, range_start timestamptz, range_end timestamptz, is_default boolean)
language sql stable set search_path = '' as $$
  select c.relname::text, c.oid,
         substring(b.bound from $re$FROM \('([^']+)'\)$re$)::timestamptz,
         substring(b.bound from $re$TO \('([^']+)'\)$re$)::timestamptz,
         b.bound = 'DEFAULT'
  from pg_catalog.pg_inherits i
  join pg_catalog.pg_class c on c.oid = i.inhrelid
  cross join lateral (select pg_catalog.pg_get_expr(c.relpartbound, c.oid) as bound) b
  where i.inhparent = 'pulselake.event_logs'::regclass
$$;

-- Creates the partition for one UTC month if it is missing. Returns true when it made one.
create function pulselake_private.create_month_partition(p_month date) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  first_day  date := date_trunc('month', p_month)::date;
  part_name  text := 'event_logs_' || to_char(first_day, 'YYYY_MM');
  from_ts    timestamptz := first_day::timestamp at time zone 'UTC';
  to_ts      timestamptz := (first_day + interval '1 month') at time zone 'UTC';
begin
  -- Two servers creating the same month at once would otherwise both try and one would fail.
  perform pg_advisory_xact_lock(hashtext('pulselake.partitions'));
  if exists (select 1 from pulselake_private.partitions() p where p.partition_name = part_name) then return false; end if;

  execute format('create table pulselake_partitions.%I (like pulselake.event_logs including defaults including constraints)', part_name);
  -- Events that arrived before their month had a partition are waiting in the default one. PostgreSQL refuses to
  -- attach a partition while the default still holds rows that belong in it, so they move across first.
  execute format('with moved as (delete from pulselake_partitions.event_logs_default where occurred_at >= %L and occurred_at < %L returning *)
                  insert into pulselake_partitions.%I select * from moved', from_ts, to_ts, part_name);
  execute format('alter table pulselake.event_logs attach partition pulselake_partitions.%I for values from (%L) to (%L)', part_name, from_ts, to_ts);
  -- The parent's policies apply to queries through the parent. This closes the side door: no policy, no access.
  execute format('alter table pulselake_partitions.%I enable row level security', part_name);
  return true;
end $$;

-- Previous month, current month and the next p_months_ahead. Safe to run as often as you like.
create function pulselake_private.ensure_partitions(p_months_ahead integer default 2) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  this_month date := date_trunc('month', now() at time zone 'UTC')::date;
  created    integer := 0;
begin
  if p_months_ahead not between 0 and 12 then raise exception 'p_months_ahead must be between 0 and 12' using errcode = '22023'; end if;
  for i in -1 .. p_months_ahead loop
    if pulselake_private.create_month_partition((this_month + make_interval(months => i))::date) then created := created + 1; end if;
  end loop;
  return created;
end $$;

-- Sizes and row counts for the storage page. Partitions are shared by all projects, so sizes describe the shared table
-- and project_rows counts only the caller's project. btree_estimate_bytes is what a B-tree on the same two columns
-- would take: 36 bytes per entry (24 of key, 8 of tuple header, 4 of line pointer) in pages 90% full.
create function pulselake_private.partition_stats(p_project uuid)
returns table (partition_name text, range_start timestamptz, range_end timestamptz, is_default boolean,
               project_rows bigint, total_rows bigint, total_bytes bigint, brin_bytes bigint, btree_estimate_bytes bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not pulselake_private.owns_project(p_project) then raise exception 'Project not found' using errcode = '42501'; end if;
  return query
  with counted as (
    select e.tableoid as relid, count(*) filter (where e.project_id = p_project) as mine, count(*) as everyone
    from pulselake.event_logs e group by e.tableoid
  )
  select p.partition_name, p.range_start, p.range_end, p.is_default,
         coalesce(c.mine, 0), coalesce(c.everyone, 0),
         pg_catalog.pg_total_relation_size(p.relid),
         coalesce((select sum(pg_catalog.pg_relation_size(i.indexrelid))::bigint
                   from pg_catalog.pg_index i join pg_catalog.pg_class ic on ic.oid = i.indexrelid join pg_catalog.pg_am am on am.oid = ic.relam
                   where i.indrelid = p.relid and am.amname = 'brin'), 0),
         (ceil(coalesce(c.everyone, 0) * 36 / (8192 * 0.9)) * 8192)::bigint
  from pulselake_private.partitions() p left join counted c on c.relid = p.relid
  order by p.is_default, p.range_start;
end $$;

-- Retention in two steps. A partition holds every project's events for a month, so it can only be dropped once it is
-- older than the longest retention any project has chosen. DROP TABLE is instant and leaves nothing to vacuum.
-- What remains is projects with a shorter retention than their neighbours: their expired rows are deleted.
-- With p_dry_run nothing changes; the result says what a real run would remove.
create function pulselake_private.run_retention(p_dry_run boolean default true, p_now timestamptz default now())
returns table (dropped_partitions text[], dropped_rows bigint, deleted_rows bigint, reclaimed_bytes bigint)
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  oldest_needed timestamptz;
  part          record;
  part_rows     bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pulselake.partitions'));
  select p_now - make_interval(days => coalesce(max(retention_days), 90)) into oldest_needed from pulselake.projects;
  dropped_partitions := '{}'; dropped_rows := 0; deleted_rows := 0; reclaimed_bytes := 0;

  for part in select * from pulselake_private.partitions() p where not p.is_default and p.range_end <= oldest_needed order by p.range_start loop
    execute format('select count(*) from pulselake_partitions.%I', part.partition_name) into part_rows;
    dropped_partitions := dropped_partitions || part.partition_name;
    dropped_rows := dropped_rows + part_rows;
    reclaimed_bytes := reclaimed_bytes + pg_catalog.pg_total_relation_size(part.relid);
    if not p_dry_run then execute format('drop table pulselake_partitions.%I', part.partition_name); end if;
  end loop;

  if p_dry_run then
    select count(*) into deleted_rows from pulselake.event_logs e join pulselake.projects p on p.id = e.project_id
    where e.occurred_at < p_now - make_interval(days => p.retention_days)
      and not exists (select 1 from pulselake_private.partitions() x where x.relid = e.tableoid and x.partition_name = any (dropped_partitions));
  else
    delete from pulselake.event_logs e using pulselake.projects p
    where p.id = e.project_id and e.occurred_at < p_now - make_interval(days => p.retention_days);
    get diagnostics deleted_rows = row_count;
    insert into pulselake_private.retention_runs (dropped_partitions, dropped_rows, deleted_rows, reclaimed_bytes)
    values (run_retention.dropped_partitions, run_retention.dropped_rows, run_retention.deleted_rows, run_retention.reclaimed_bytes);
  end if;
  return next;
end $$;

create function pulselake_private.forget_project_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from pulselake.event_logs where project_id = old.id;
  return old;
end $$;
create trigger forget_project_events after delete on pulselake.projects
  for each row execute function pulselake_private.forget_project_events();

-- Catches events outside every monthly range, so an insert never fails for want of a partition.
create table pulselake_partitions.event_logs_default partition of pulselake.event_logs default;
alter table pulselake_partitions.event_logs_default enable row level security;
select pulselake_private.ensure_partitions(2);
