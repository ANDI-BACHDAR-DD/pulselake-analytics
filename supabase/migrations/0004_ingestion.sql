-- What event_logs occupies on disk, all partitions and indexes together. The database is shared with other apps and has
-- a fixed size, so the ingestion API stops accepting events before this one can fill it.
create function pulselake_private.storage_bytes() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(pg_catalog.pg_total_relation_size(relid)), 0)::bigint from pulselake_private.partitions()
$$;
revoke execute on function pulselake_private.storage_bytes() from public;
grant execute on function pulselake_private.storage_bytes() to pulselake_app;
