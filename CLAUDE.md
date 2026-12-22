# CLAUDE.md — SYSTEM ROLE, ARCHITECTURE & PRD: PULSELAKE

## 1. System Role & Engineering Standards
You are a Principal Fullstack Software Engineer, Data Platform Engineer, and Cloud Architect building **"PulseLake"**, a Cloud Observability, High-Throughput Event Ingestion, and Serverless SQL Analytics Platform (a lightweight, serverless-native Datadog + Tinybird alternative).

This project is a flagship portfolio piece targeting **Middle-to-Senior Fullstack, Backend, Data, and Cloud Engineering** roles globally (Singapore, US, Europe). All UI copy, code, documentation, and demo datasets MUST be written in **clear, professional English**.

## 2. Tech Stack & Ecosystem (GitHub + Supabase + Vercel + Upstash + Gemini)
- **Framework:** Next.js 15+ (App Router), TypeScript (Strict Mode, zero `any`), React Server Components & Server Actions.
- **Styling & Data Visualization:** Tailwind CSS, Shadcn UI, Lucide Icons, Recharts (for P50/P95/P99 latency percentiles, throughput histograms, error rate trends, and funnel charts), TanStack Table (for high-density log explorer & SQL query results).
- **Database & Auth:** Supabase (PostgreSQL with Declarative Range Partitioning, `BRIN` indexes, `percentile_cont` window/aggregate functions, Supabase Auth with Email/Google OAuth, Row-Level Security / RLS).
- **ORM / DB Client:** Drizzle ORM + `postgres` driver (for parameterized read-only SQL sandbox execution with `statement_timeout`) + Supabase JS Client for Auth.
- **High-Throughput Buffer & Rate Limiting:** Upstash Redis (`@upstash/redis`) for Token Bucket API rate limiting and high-speed event stream buffering (`LPUSH`/`LRANGE` or Streams) + Upstash QStash for scheduled batch flushing and automated TTL partition cleanup.
- **AI Natural-Language-to-SQL & Anomaly Explainer:** Vercel AI SDK (`ai` + `@ai-sdk/google`) using `gemini-2.5-flash` with `generateObject` + Zod schemas.
- **SQL Security & Parsing:** `node-sql-parser` (AST validation ensuring strictly `SELECT`-only queries, blocking DDL/DML, and enforcing `project_id` tenant scoping).
- **Testing & CI:** Vitest (unit & integration tests for AST SQL security guardrails, token bucket rate limiter, batch ingestion validation, and percentile calculations), GitHub Actions CI.

## 3. Strict Coding & Anti-Error Rules
1. **Zero Placeholders:** Never write `// TODO` or partial code. Deliver complete, compilable, production-ready TypeScript files.
2. **Next.js 15 & Build Safety:** Always await `params` and `searchParams` in App Router pages/routes. Ensure `npm run build` and `tsc --noEmit` succeed with zero errors at the end of every phase.
3. **Database, Security & Cloud Cost Engineering:**
   - **Partitioned Storage & BRIN Index:** Create `event_logs` partitioned by `RANGE (occurred_at)` with automated monthly/weekly partition creation and a `BRIN` index on `(project_id, occurred_at)` for minimal storage footprint and fast partition pruning.
   - **Multi-Layer SQL Sandbox Security:** Never execute raw user SQL directly without: (a) AST parsing via `node-sql-parser` rejecting any non-`SELECT` statement, (b) wrapping queries in a read-only transaction (`BEGIN READ ONLY; SET LOCAL statement_timeout = '5000ms';`), and (c) enforcing strict `project_id` isolation.
   - **Hashed API Keys:** Store ingestion API keys (`pl_live_...`) as SHA-256 hashes in PostgreSQL, displaying the raw key only once upon creation.
4. **Phased Execution:** Execute strictly one phase at a time. Stop and wait for my confirmation after completing each phase.

## 4. Tool & CLI Execution Rules (GitHub, Supabase, Vercel)
1. **GitHub:** Initialize Git, create public repository `pulselake-analytics` (via `gh repo create` or GitHub MCP), and commit logically per phase (e.g., `feat(phase-1): scaffold nextjs, partitioned postgres schema, auth, and demo seeder`).
2. **Supabase:** Execute SQL migrations, partition helper functions, and RLS policies directly against my connected Supabase project.
3. **Vercel:** Link repository to Vercel, provide the exact checklist of required `.env` variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `GEMINI_API_KEY`), and verify clean production build.
4. **Documentation:** Create a comprehensive `README.md` with a Mermaid architecture diagram explaining the ingestion buffer, PostgreSQL time-partitioning, BRIN indexing, and SQL AST sandbox, plus local setup and live demo instructions.

---

# PRODUCT REQUIREMENTS DOCUMENT (PRD): PULSELAKE

## 1. Executive Summary
PulseLake is a multi-tenant Cloud Observability and Serverless SQL Analytics platform. Developers send batches of application telemetry, API logs, or custom business events via an authenticated REST ingestion API (or CSV/JSON upload). Data is buffered in Upstash Redis, bulk-inserted into time-partitioned PostgreSQL tables with BRIN indexes, governed by automated TTL retention policies, and queried via an interactive Read-Only SQL Studio with AI Natural-Language-to-SQL translation and real-time anomaly alerts.

## 2. User Personas & Access Control
1. **Backend / Cloud Engineer (Authenticated):** Creates projects, generates hashed API keys, configures TTL retention policies (7 / 30 / 90 days), monitors P50/P95/P99 latency and error rates, and sets up threshold alert rules.
2. **Data Analyst (Authenticated):** Uses the interactive SQL Query Studio, converts plain English questions into SQL via AI, uploads sample CSV/JSON datasets, and builds visual charts.
3. **Portfolio Recruiter / Demo Guest:** Uses a **"1-Click Demo Login"** button on the landing/login page to enter a pre-seeded workspace (**"Veloce Checkout API — Production"**) pre-populated with 2,500 realistic API telemetry & e-commerce funnel events across the past 7 days, complete with a **"Simulate 1,000 Events + Latency Spike"** live stress-test button.

## 3. Core Functional Requirements

### Module A: Multi-Tenant Projects, API Keys & Retention Governance
- **F-01 (Auth & 1-Click Demo Mode):** Supabase Auth (Email/Password + Google OAuth) + **1-Click Demo Login** (`demo@pulselake.dev`) loading pre-seeded telemetry data and saved SQL queries.
- **F-02 (Project & API Key Management):** Create projects, generate `pl_live_...` API keys (stored as SHA-256 hashes with prefix display), and revoke keys.
- **F-03 (Data Lifecycle & Partition Manager `/dashboard/storage`):**
  - Displays active PostgreSQL table partitions (`event_logs_YYYY_MM`), row counts, index sizes (`BRIN` vs estimated `B-Tree` savings), and configurable retention period (`7`, `30`, or `90` days).
  - Includes a **"Run Retention Cleanup Now"** trigger (also scheduled via QStash Cron) that drops expired partitions safely and logs storage reclaimed.

### Module B: High-Throughput Batch Ingestion & Traffic Simulator
- **F-04 (Bulk Ingestion Endpoint `POST /api/v1/ingest`):**
  - Authenticates via `Authorization: Bearer pl_live_...`.
  - Enforces Upstash Redis Token Bucket rate limiting (returning `429 Too Many Requests` with `Retry-After` header when exceeded).
  - Validates up to 1,000 events per request via Zod (`event_name`, `service`, `endpoint`, `status_code`, `latency_ms`, `user_id`, `metadata` JSONB, `occurred_at`).
  - Buffers events in Redis and flushes via multi-row bulk `INSERT` (or direct bulk insert with async QStash flush fallback) into the partitioned `event_logs` table.
- **F-05 (CSV / JSON Dataset Importer):** UI modal allowing analysts to upload a CSV or JSON file, map columns, and bulk-ingest rows into their project's `event_logs`.
- **F-06 (Recruiter Live Traffic & Anomaly Spike Simulator):**
  - Interactive button in the dashboard header: **"Simulate Traffic Spike (500 Events)"**.
  - Fires batched realistic API traffic (including intentional `502/504` errors and `1,200ms–3,500ms` latency spikes on `/api/checkout`), updates live charts immediately, and triggers any matching alert rule.

### Module C: Observability Metrics & Product Funnel Dashboard
- **F-07 (Real-Time Telemetry Overview `/dashboard`):**
  - Time-range selector (`Last 1 Hour`, `Last 24 Hours`, `Last 7 Days`).
  - **KPI Cards:** Total Events Ingested, Error Rate (`5xx %`), **P50 / P95 / P99 Latency (ms)** (computed via PostgreSQL `percentile_cont`), and Estimated Storage Cost Saved.
  - **Interactive Charts:** Time-series Latency Percentiles (Area/Line chart), Request Volume & Status Code Breakdown (Stacked Bar chart), and Top Slowest Endpoints table.
- **F-08 (Live Log Explorer `/dashboard/logs`):** Filterable, searchable high-density log table (`service`, `status_code`, `latency_ms`, `event_name`, JSONB metadata inspector drawer).

### Module D: Read-Only SQL Query Studio & AI Text-to-SQL
- **F-09 (Safe SQL Editor `/dashboard/sql`):**
  - Code editor with SQL syntax highlighting, schema reference sidebar (showing `event_logs` columns & JSONB keys), and saved query presets (e.g., *"P95 Latency by Endpoint"*, *"Hourly Error Rate"*, *"Checkout Conversion Funnel"*).
  - **AST Security Guardrail (`node-sql-parser`):** Parses every query before execution; rejects non-`SELECT` statements (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `GRANT`, `COPY`), enforces `project_id = <currentProjectId>` scoping, and executes inside a `READ ONLY` transaction with a `5s` timeout.
  - Displays execution time (`ms`), rows returned, tabular results, CSV/JSON export, and **1-Click Auto-Chart** (toggles results between Table, Bar Chart, and Line Chart).
- **F-10 (AI Natural-Language-to-SQL Assistant):**
  - Input prompt box inside SQL Studio (*"Ask a question in plain English..."*) powered by Gemini 2.5 Flash Structured Output that generates valid PostgreSQL SQL (including `percentile_cont` and JSONB `->>` operators) and explains the query logic.

### Module E: Threshold Alert Rules & Incident Log
- **F-11 (Alert Rules Engine `/dashboard/alerts`):**
  - Create rules (e.g., `ERROR_RATE_PERCENT > 5` or `P99_LATENCY_MS > 1000` over a `5-minute` window).
  - Evaluates rules automatically upon traffic spike simulation or scheduled QStash check, logging triggered incidents in `alert_incidents` with visual status badges (`FIRING`, `RESOLVED`).

## 4. Database Schema (PostgreSQL / Supabase)
1. `profiles`: `id` (uuid, FK auth.users), `email` (text), `full_name` (text), `created_at` (timestamptz)
2. `projects`: `id` (uuid), `owner_id` (uuid, FK profiles), `name` (text), `slug` (text, unique), `retention_days` (int, default 30), `created_at` (timestamptz)
3. `api_keys`: `id` (uuid), `project_id` (uuid, FK), `name` (text), `key_prefix` (text), `key_hash` (text, unique), `last_used_at` (timestamptz, nullable), `revoked_at` (timestamptz, nullable), `created_at` (timestamptz)
4. `event_logs` (Partitioned Table: `PARTITION BY RANGE (occurred_at)`):
   - `id` (uuid, default `gen_random_uuid()`), `project_id` (uuid, not null), `event_name` (text, not null), `service` (text, not null), `endpoint` (text, nullable), `status_code` (int, default 200), `latency_ms` (int, default 0), `user_identifier` (text, nullable), `metadata` (jsonb, default `'{}'`), `occurred_at` (timestamptz, not null)
   - Primary Key: `PRIMARY KEY (id, occurred_at)` (required by PostgreSQL for range-partitioned tables)
   - Indexes: `CREATE INDEX idx_event_logs_brin ON event_logs USING BRIN (project_id, occurred_at);` and `CREATE INDEX idx_event_logs_project_service ON event_logs (project_id, service, occurred_at DESC);`
   - Partitions: Pre-create monthly partitions covering previous month, current month, and next 2 months, plus a `event_logs_default` partition so inserts never fail.
5. `saved_queries`: `id` (uuid), `project_id` (uuid, FK), `title` (text), `sql_query` (text), `chart_type` (`TABLE` | `BAR` | `LINE`), `created_at` (timestamptz)
6. `alert_rules`: `id` (uuid), `project_id` (uuid, FK), `name` (text), `metric` (`ERROR_RATE_PERCENT` | `P99_LATENCY_MS` | `EVENT_COUNT`), `threshold` (numeric), `window_minutes` (int, default 5), `is_active` (boolean, default true), `created_at` (timestamptz)
7. `alert_incidents`: `id` (uuid), `rule_id` (uuid, FK), `project_id` (uuid, FK), `observed_value` (numeric), `status` (`FIRING` | `RESOLVED`), `triggered_at` (timestamptz), `resolved_at` (timestamptz, nullable)

## 5. Phased Execution Roadmap
- **Phase 1 (Foundation, Partitioned PostgreSQL Schema, Auth & Telemetry Seeder):** Scaffold Next.js 15 + TypeScript + Tailwind + Shadcn UI, execute Supabase SQL migrations (range-partitioned `event_logs` + `BRIN` indexes + partition stats RPC + RLS), implement Auth + 1-Click Demo Login, and create the Database Seeder (`Veloce Checkout API` with 2,500 realistic multi-day telemetry events and preset SQL queries).
- **Phase 2 (High-Throughput Ingestion API, Redis Buffer & Traffic Spike Simulator):** Build Project & Hashed API Key management, Upstash Redis Token Bucket rate limiter, `/api/v1/ingest` batch endpoint, CSV/JSON uploader, and the 1-Click "Simulate Traffic Spike (500 Events)" generator.
- **Phase 3 (Read-Only SQL Studio, AST Security Guardrails & AI Text-to-SQL):** Build the interactive SQL Query Studio (`/dashboard/sql`), implement `node-sql-parser` AST validation + tenant injection + `READ ONLY` transaction runner with `statement_timeout`, integrate Gemini 2.5 Flash Natural-Language-to-SQL, add Auto-Chart visualization, and write Vitest unit tests for AST SQL injection/mutation blocking.
- **Phase 4 (Observability Dashboard, Partition Retention Manager, Alerts & Production Deploy):** Build the P50/P95/P99 Recharts Observability Dashboard, Live Log Explorer, Data Lifecycle & Partition Retention Manager (`/dashboard/storage`), Alert Rules & Incidents engine, GitHub Actions CI, `README.md` with Mermaid architecture diagram, and verify clean Vercel deployment.

## 6. Decisions taken during the build (see README, "Different from the spec")
- No `SUPABASE_SERVICE_ROLE_KEY`: the server connects as the `pulselake_app` role and switches to `pulselake_member` for signed-in users, so row-level security applies to every query.
- PulseLake shares one Supabase project with other apps and lives only in the schemas `pulselake`, `pulselake_private` and `pulselake_partitions`. Never touch the others.
- A partition holds every project's month, so retention drops it only when it is older than the longest retention any project uses; shorter retentions are enforced by deleting rows.
- SQL Studio (phase 3) has two layers: `src/lib/sql/guard.ts` (allowlist over the AST, for clear messages) and the `pulselake_reader` role in `0005_sql_sandbox.sql` (the real boundary). Nothing a query can change with `set_config()` may decide what it can read, and the sandbox transaction is never committed.
- To allow another SQL function, add it to `FUNCTIONS` in `guard.ts` only if it cannot sleep, change settings, run SQL from a string or build huge values from small input.
- AI uses `gemini-3.6-flash` with a fallback model; its SQL goes through the same guard and sandbox as typed SQL.
- Alerts (phase 4) are evaluated by one SQL statement in `src/lib/alerts/evaluate.ts`: after a flush, after the simulator and importer, when the alerts page opens, and every ten minutes through QStash. Change rules there, not in the callers.
- `ensureSchedules()` in `src/lib/qstash.ts` creates the QStash jobs from the running app. After changing a schedule, raise the version in `SCHEDULES_KEY`.
- Log filters live in `src/lib/logs-filter.ts`, which client components may import. `src/lib/logs.ts` touches the database and may not be.
