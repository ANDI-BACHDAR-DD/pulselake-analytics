-- Rate-limit counters are only read while their window is open. The daily maintenance job removes the old ones.
create function pulselake_private.prune_rate_limits() returns integer
language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  delete from pulselake_private.rate_limits where window_start < now() - interval '2 days';
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke execute on function pulselake_private.prune_rate_limits() from public;
grant execute on function pulselake_private.prune_rate_limits() to pulselake_app;

-- The previous month is only worth a partition while some project still keeps events from it. Without this rule, a
-- deployment where every project keeps 7 days would drop that partition and create it again on every run.
create or replace function pulselake_private.ensure_partitions(p_months_ahead integer default 2) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  this_month    date := date_trunc('month', now() at time zone 'UTC')::date;
  oldest_needed timestamptz;
  created       integer := 0;
begin
  if p_months_ahead not between 0 and 12 then raise exception 'p_months_ahead must be between 0 and 12' using errcode = '22023'; end if;
  select now() - make_interval(days => coalesce(max(retention_days), 90)) into oldest_needed from pulselake.projects;
  for i in -1 .. p_months_ahead loop
    -- The same comparison run_retention() uses: a month that ended before anything still needed.
    continue when ((this_month + make_interval(months => i + 1)) at time zone 'UTC') <= oldest_needed;
    if pulselake_private.create_month_partition((this_month + make_interval(months => i))::date) then created := created + 1; end if;
  end loop;
  return created;
end $$;
