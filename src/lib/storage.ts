import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { asServer, asUser, pgCode } from "./db/client";
import { projects, retentionRuns } from "./db/schema";
import { AppError } from "./errors";
import { log } from "./log";
import { requireProject } from "./projects";

export const RETENTION_DAYS = [7, 30, 90] as const;
export type RetentionDays = (typeof RETENTION_DAYS)[number];
export type PartitionStat = { name: string; start: Date | null; projectRows: number; totalRows: number; totalBytes: number; brinBytes: number; btreeEstimateBytes: number };
export type RetentionResult = { droppedPartitions: string[]; droppedRows: number; deletedRows: number; reclaimedBytes: number };

export const loadPartitions = (userId: string, projectId: string): Promise<PartitionStat[]> =>
  asUser(userId, async (tx) => {
    const rows = await tx.execute<{ partition_name: string; range_start: string | null; project_rows: string; total_rows: string; total_bytes: string; brin_bytes: string; btree_estimate_bytes: string }>(
      sql`select * from pulselake_private.partition_stats(${projectId})`);
    return rows.map((r) => ({
      name: r.partition_name, start: r.range_start ? new Date(r.range_start) : null, projectRows: Number(r.project_rows), totalRows: Number(r.total_rows),
      totalBytes: Number(r.total_bytes), brinBytes: Number(r.brin_bytes), btreeEstimateBytes: Number(r.btree_estimate_bytes),
    }));
  });

/** How many events each setting would remove, so the choice can be made with the number in view. */
const countOlder = (userId: string, projectId: string): Promise<Record<RetentionDays, number>> =>
  asUser(userId, async (tx) => {
    const [older] = await tx.execute<{ d7: number; d30: number; d90: number }>(sql`
      select (count(*) filter (where occurred_at < now() - interval '7 days'))::int as d7,
             (count(*) filter (where occurred_at < now() - interval '30 days'))::int as d30,
             (count(*) filter (where occurred_at < now() - interval '90 days'))::int as d90
      from pulselake.event_logs where project_id = ${projectId}`);
    return { 7: older?.d7 ?? 0, 30: older?.d30 ?? 0, 90: older?.d90 ?? 0 };
  });

/** Past runs cover every project, so they are read by the server and hold totals only. */
export async function loadStorage(userId: string, projectId: string) {
  const [partitions, older, runs] = await Promise.all([
    loadPartitions(userId, projectId), countOlder(userId, projectId), asServer((tx) => tx.select().from(retentionRuns).orderBy(desc(retentionRuns.id)).limit(8)),
  ]);
  return { partitions, older, runs };
}

/** Only partitions that hold events: an empty BRIN index already takes 24 kB, which says nothing about the design. */
export function indexSavings(partitions: readonly PartitionStat[]) {
  const used = partitions.filter((p) => p.totalRows > 0);
  const brin = used.reduce((sum, p) => sum + p.brinBytes, 0);
  const btree = used.reduce((sum, p) => sum + p.btreeEstimateBytes, 0);
  return { brin, btree, saved: Math.max(0, btree - brin), percent: btree > brin ? (100 * (btree - brin)) / btree : 0 };
}

export const setRetention = (userId: string, projectId: string, days: RetentionDays) =>
  asUser(userId, async (tx) => {
    await requireProject(tx, projectId);
    await tx.update(projects).set({ retentionDays: days }).where(eq(projects.id, projectId));
  });

/** Removes what every project's own setting says has expired, and makes sure the coming months have a partition. */
export async function runRetention(): Promise<RetentionResult> {
  try {
    return await asServer(async (tx) => {
      const [r] = await tx.execute<{ dropped_partitions: string[]; dropped_rows: string; deleted_rows: string; reclaimed_bytes: string }>(sql`select * from pulselake_private.run_retention(false)`);
      await tx.execute(sql`select pulselake_private.ensure_partitions(2)`);
      const result = { droppedPartitions: r?.dropped_partitions ?? [], droppedRows: Number(r?.dropped_rows ?? 0), deletedRows: Number(r?.deleted_rows ?? 0), reclaimedBytes: Number(r?.reclaimed_bytes ?? 0) };
      log("info", "retention.done", result);
      return result;
    });
  } catch (error) {
    if (pgCode(error) === "55P03") throw new AppError(503, "BUSY", "The event store is busy. Nothing was removed. Try again in a moment.");
    throw error;
  }
}
