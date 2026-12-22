# PulseLake

API telemetry you can question in SQL. PulseLake keeps events in time-partitioned PostgreSQL and shows what averages hide: the slowest requests, when they happened, and which service was behind them.

> Built in four phases. **Phases 1 and 2 are done**: storage, access control, the demo workspace, and everything that brings events in. Next: SQL Studio with AI (phase 3), then the full dashboard, retention and alerts (phase 4).

## What works now

- **One-click demo**: enters a workspace with 2,500 events from the past 7 days, including a 45-minute payment outage, and five saved queries that lead to its cause.
- **Ingestion API**: `POST /api/v1/ingest` takes up to 1,000 events per request, answers `202` from a Redis buffer and writes to PostgreSQL in bulk.
- **Projects and API keys**: keys are shown once, stored as SHA-256 hashes and can be revoked.
- **Traffic spike**: one button sends 500 events with a failing checkout through the same path as real traffic.
- **CSV and JSON import**: the browser reads the file, guesses which column is which and shows what will not fit before anything is sent.
- **Partitioned event store**: `event_logs` is split by month, with a BRIN index per partition. Partitions are created ahead of time, and a default partition catches anything outside them, so an insert never fails for want of one.
- **Retention**: whole months are dropped once no project needs them; what is left is deleted per project. A dry run reports what would go.
- **Tenant isolation in the database**: row-level security filters every query a signed-in person makes. A test proves that a query without a project filter still returns only their rows.

## Sending events

Create a key under **Projects and keys**, then:

```bash
curl -X POST https://<your-deployment>/api/v1/ingest \
  -H "Authorization: Bearer pl_live_..." \
  -H "Content-Type: application/json" \
  -d '{"events":[{"event_name":"order_completed","service":"order-service","endpoint":"POST /orders","status_code":201,"latency_ms":95,"user_id":"u_42","metadata":{"region":"eu"},"occurred_at":"2026-12-22T09:30:00Z"}]}'
```

Only `event_name` and `service` are required. A batch is stored completely or not at all, and errors name the field: `events.3.status_code`.

| Status | Meaning |
| --- | --- |
| `202` | Accepted. `stored` is `false` while the events are in the buffer. |
| `401` | No valid key. A revoked key gets the same answer as an unknown one. |
| `413`, `422` | Body over 1 MB, or an event that breaks a rule. |
| `429` | Over the burst (5,000 events), the steady rate (100 per second) or the day (25,000). `Retry-After` says when to try again. |
| `507` | The whole deployment has reached its storage limit. |

## How an event gets in

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Ingestion API
    participant R as Upstash Redis
    participant Q as QStash
    participant P as PostgreSQL
    C->>A: POST /api/v1/ingest (up to 1,000 events)
    A->>P: Find the project by the key's hash
    A->>A: Validate, give each event an id
    A->>R: One script: take tokens, count the day, append to the stream
    A-->>C: 202 Accepted
    A->>Q: First batch since the last flush: call the worker in 2 s
    Note over A,R: 500 or more waiting: flush now instead
    Q->>A: Signed call to /api/workers/flush
    A->>R: Read the stream
    A->>P: One bulk insert, ON CONFLICT DO NOTHING
    A->>R: Remove what was committed
```

## Decisions worth knowing

**No event is lost, and none is counted twice.** Events leave Redis only after their transaction has committed. If a worker dies in between, the next one stores them again, and because each event got its id before it was buffered, storing it again does nothing. That also means two workers may run at once without a lock.

**One script for limiting and buffering.** Taking tokens and appending the batch happen in one Redis script. As separate commands, two requests could spend the same tokens, or tokens could be spent on a batch that never arrived.

**Redis is allowed to fail.** If it does not answer, events go straight to PostgreSQL, under a coarser limit kept there.

**One bad batch does not block the rest.** Validation is stricter than the database, so this should not happen; if it does, that batch is set aside and logged, and the others are stored.

**Why BRIN.** Events arrive in time order, so neighbouring rows have neighbouring timestamps. A BRIN index stores one range per 32 blocks instead of one entry per row, and stays tiny while the table grows. `autosummarize` covers new blocks between vacuums; a block without a summary has to be read by every query.

**Why retention is not just `DROP TABLE`.** A monthly partition holds all projects' events. Dropping it when one project's 7 days are over would erase a neighbour's 90. So a partition is dropped only when it is older than the longest retention in use, and projects with shorter retention have their expired rows deleted.

**Late partitions.** If events for a month arrive before its partition exists, they wait in the default partition. PostgreSQL then refuses to attach that month, so `create_month_partition` moves those rows across first, in the same transaction.

**No side door.** Row-level security on a partitioned table applies to queries through the parent. Each partition therefore lives in a schema nobody can use, with row-level security on and no policy.

## Different from the spec

| Spec | Here | Why |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Two restricted database roles | A service role key bypasses every policy. If it leaked, so would every project. |
| Tables in `public` | Own schemas | The Supabase project is shared with other apps, and these schemas are not exposed through its Data API. |
| Simulator sends 1,000 or 500 events | 500 | The spec names both numbers; the detailed requirement says 500. |
| Rate limit only | Plus a daily quota and a storage limit | The free database is 500 MB and shared. One runaway client must not fill it for everyone. |
| `project_id` in `event_logs` | No foreign key | It would add a lookup to every inserted row. A trigger removes the events of a deleted project. |

## Run it locally

Needs Node.js 22 and PostgreSQL 16 or newer. The tests also need `redis-server`. Without Upstash settings the app still runs and writes events directly to PostgreSQL.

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
