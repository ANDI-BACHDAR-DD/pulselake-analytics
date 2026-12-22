import { bigint, boolean, integer, jsonb, numeric, pgSchema, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Typed view of the tables in supabase/migrations, which are the source of truth: partitions, BRIN indexes, checks and
 * policies are written there in SQL, because Drizzle cannot express them.
 */
const pulselake = pgSchema("pulselake");
const at = (name: string) => timestamp(name, { withTimezone: true });

export const chartType = pulselake.enum("chart_type", ["TABLE", "BAR", "LINE"]);
export const alertMetric = pulselake.enum("alert_metric", ["ERROR_RATE_PERCENT", "P99_LATENCY_MS", "EVENT_COUNT"]);
export const incidentStatus = pulselake.enum("incident_status", ["FIRING", "RESOLVED"]);

export const profiles = pulselake.table("profiles", {
  id: uuid().primaryKey(),
  email: text().notNull(),
  fullName: text("full_name").notNull(),
  demoSeededAt: at("demo_seeded_at"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const projects = pulselake.table("projects", {
  id: uuid().primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  name: text().notNull(),
  slug: text().notNull().unique(),
  retentionDays: integer("retention_days").notNull().default(30),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const apiKeys = pulselake.table("api_keys", {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text().notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  lastUsedAt: at("last_used_at"),
  revokedAt: at("revoked_at"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const eventLogs = pulselake.table("event_logs", {
  id: uuid().notNull().defaultRandom(),
  projectId: uuid("project_id").notNull(),
  eventName: text("event_name").notNull(),
  service: text().notNull(),
  endpoint: text(),
  statusCode: integer("status_code").notNull().default(200),
  latencyMs: integer("latency_ms").notNull().default(0),
  userIdentifier: text("user_identifier"),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  occurredAt: at("occurred_at").notNull(),
}, (t) => [primaryKey({ columns: [t.id, t.occurredAt] })]);

export const savedQueries = pulselake.table("saved_queries", {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text().notNull(),
  sqlQuery: text("sql_query").notNull(),
  chartType: chartType("chart_type").notNull().default("TABLE"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const alertRules = pulselake.table("alert_rules", {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text().notNull(),
  metric: alertMetric().notNull(),
  threshold: numeric({ mode: "number" }).notNull(),
  windowMinutes: integer("window_minutes").notNull().default(5),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const alertIncidents = pulselake.table("alert_incidents", {
  id: uuid().primaryKey().defaultRandom(),
  ruleId: uuid("rule_id").notNull().references(() => alertRules.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  observedValue: numeric("observed_value", { mode: "number" }).notNull(),
  status: incidentStatus().notNull().default("FIRING"),
  triggeredAt: at("triggered_at").notNull().defaultNow(),
  resolvedAt: at("resolved_at"),
});

export const retentionRuns = pgSchema("pulselake_private").table("retention_runs", {
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  ranAt: at("ran_at").notNull().defaultNow(),
  droppedPartitions: text("dropped_partitions").array().notNull(),
  droppedRows: bigint("dropped_rows", { mode: "number" }).notNull(),
  deletedRows: bigint("deleted_rows", { mode: "number" }).notNull(),
  reclaimedBytes: bigint("reclaimed_bytes", { mode: "number" }).notNull(),
});
