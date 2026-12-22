# PulseLake

API telemetry you can question in SQL. PulseLake keeps events in time-partitioned PostgreSQL and shows what averages hide: the slowest requests, when they happened, and which service was behind them.

> Built in four phases. **Phases 1 to 3 are done**: storage, access control, the demo workspace, everything that brings events in, and SQL Studio. Next: the full dashboard, log explorer, retention page and alerts (phase 4).

## What works now

- **One-click demo**: enters a workspace with 2,500 events from the past 7 days, including a 45-minute payment outage, and five saved queries that lead to its cause.
- **SQL Studio**: write SQL against your own events, see the answer as a table, bars or a line, and export it as CSV or JSON. Mistakes are marked on the line they are on.
- **Questions in plain English**: Gemini writes the query and explains it. The query is checked before you see it, and sent back to the model once with PostgreSQL's own error if it is wrong.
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

## How a query stays inside its project

SQL Studio runs text that a stranger typed, on a database shared with other projects and other apps. Two independent layers stand in between. The first explains, the second enforces.

```mermaid
flowchart TD
    Q["SQL from a person or from the AI"] --> G["1. Guard: parse to a syntax tree (node-sql-parser)"]
    G -->|"not a single SELECT, another table,<br/>a function that is not on the list"| X["Refused, with the reason"]
    G --> T["Transaction: write down the project, then READ ONLY,<br/>5 s timeout, switch to pulselake_reader"]
    T --> D["PostgreSQL parses it without running it:<br/>one statement, real columns, their types"]
    D --> F["2. run_sandboxed(): refuse if the plan is too expensive,<br/>then run it, at most 1,000 rows or 1 MB"]
    F --> P["Row-level security: only the project<br/>written down for this transaction"]
    P --> R["Always ROLLBACK"]
```

**The guard is an allowlist.** "Is it a SELECT?" is the wrong question: `SELECT pg_sleep(60)`, `SELECT set_config(...)` and `SELECT * INTO copy FROM ...` all are. The guard walks the whole tree and refuses every node type, function, table and type conversion it does not know.

**The guard is not the boundary.** A parser written in JavaScript will at some point read a query differently from PostgreSQL. So half of the attack tests skip the guard and send the query straight to the database, which has to refuse by itself:

- `pulselake_reader` may do one thing: `SELECT` on `event_logs`.
- Its policy looks the project up by transaction id, in a table the query cannot write. A setting such as `app.project_id` would not do, because any `SELECT` can call `set_config()`.
- `set_config('role', ...)` could lead back to the server's own role, since that is who logged in. PostgreSQL does not allow it inside a `SECURITY DEFINER` function, so the query runs in one that `pulselake_reader` owns.
- The transaction never commits. A setting changed with `set_config(..., false)` would otherwise survive on the pooled connection and reach the next visitor.

**The project filter is not added to the query text.** The spec asks for `project_id = <current>` in the query. Rewriting SQL is where such sandboxes usually break (an `OR`, a `UNION`, a subquery that was missed). The policy applies to every read of the table, wherever it is in the query.

**The AI has no privileges.** Its query passes the same guard and the same sandbox. Event names and metadata are part of its prompt, so an event could try to instruct it; the worst result is a wrong query on the reader's own project.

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
| Inject `project_id` into the query | Row-level security in the sandbox role | See "How a query stays inside its project". |
| `gemini-2.5-flash` with `generateObject` | `gemini-3.6-flash`, with a lighter model as fallback, through `generateText` and `Output.object` | Google no longer offers 2.5 to new API keys, and the AI SDK deprecated `generateObject`. |
| `project_id` in `event_logs` | No foreign key | It would add a lookup to every inserted row. A trigger removes the events of a deleted project. |

## Run it locally

Needs Node.js 22 and PostgreSQL 16 or newer. The tests also need `redis-server`. Without Upstash settings the app still runs and writes events directly to PostgreSQL. Without `GEMINI_API_KEY`, SQL Studio works and only the question box is off.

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
