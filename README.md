# PulseLake

API telemetry you can question in SQL. PulseLake keeps events in time-partitioned PostgreSQL and shows what averages hide: the slowest requests, when they happened, and which service was behind them.

> Built in four phases. **Phase 1 is done**: storage, access control, sign-in and the demo workspace. Next: the ingestion API (phase 2), SQL Studio with AI (phase 3), the full dashboard, retention and alerts (phase 4).

## What works now

- **One-click demo**: enters a workspace with 2,500 events from the past 7 days, including a 45-minute payment outage, and five saved queries that lead to its cause.
- **Partitioned event store**: `event_logs` is split by month, with a BRIN index per partition. Partitions are created ahead of time, and a default partition catches anything outside them, so an insert never fails for want of one.
- **Retention**: whole months are dropped once no project needs them; what is left is deleted per project. A dry run reports what would go.
- **Tenant isolation in the database**: row-level security filters every query a signed-in person makes. A test proves that a query without a project filter still returns only their rows.

## Decisions worth knowing

**Why BRIN.** Events arrive in time order, so neighbouring rows have neighbouring timestamps. A BRIN index stores one range per 32 blocks instead of one entry per row, and stays tiny while the table grows. `autosummarize` covers new blocks between vacuums; a block without a summary has to be read by every query.

**Why retention is not just `DROP TABLE`.** A monthly partition holds all projects' events. Dropping it when one project's 7 days are over would erase a neighbour's 90. So a partition is dropped only when it is older than the longest retention in use, and projects with shorter retention have their expired rows deleted.

**Late partitions.** If events for a month arrive before its partition exists, they wait in the default partition. PostgreSQL then refuses to attach that month, so `create_month_partition` moves those rows across first, in the same transaction.

**No side door.** Row-level security on a partitioned table applies to queries through the parent. Each partition therefore lives in a schema nobody can use, with row-level security on and no policy.

## Different from the spec

| Spec | Here | Why |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Two restricted database roles | A service role key bypasses every policy. If it leaked, so would every project. |
| Tables in `public` | Own schemas | The Supabase project is shared with other apps, and these schemas are not exposed through its Data API. |
| `project_id` in `event_logs` | No foreign key | It would add a lookup to every inserted row. A trigger removes the events of a deleted project. |

## Run it locally

Needs Node.js 22 and PostgreSQL 16 or newer.

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev
```

Apply `supabase/migrations/*.sql` in order, set a password for the `pulselake_app` role, then run `supabase/demo.sql` once to create the demo account. The app fills the workspace the first time someone opens the demo.

```bash
npm test          # rebuilds a throwaway database from the migrations; set TEST_DATABASE_URL if it is not on localhost
npm run typecheck
npm run lint
npm run build
```
