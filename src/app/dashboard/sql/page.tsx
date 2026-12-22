import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Studio } from "@/components/sql/studio";
import { requireMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { currentProject } from "@/lib/projects";
import { clientIp } from "@/lib/rate-limit";
import { COLUMNS, loadShape } from "@/lib/sql/schema-info";
import { execute, listQueries } from "@/lib/sql/studio";

export const metadata: Metadata = { title: "SQL Studio" };
/** The AI may need a second attempt, so actions on this page get longer than the default. */
export const maxDuration = 60;

const STARTER = `SELECT service, count(*) AS events
FROM event_logs
GROUP BY service
ORDER BY events DESC`;

export default async function SqlPage({ searchParams }: { searchParams: Promise<{ query?: string | string[] }> }) {
  const { user } = await requireMember("/dashboard/sql");
  const { current } = await currentProject(user.id);
  if (!current) redirect("/dashboard/projects");
  const [{ query }, queries, shape] = await Promise.all([searchParams, listQueries(user.id, current.id), loadShape(user.id, current.id)]);
  const first = queries.find((q) => q.id === query) ?? queries[0] ?? { id: "", title: "", sql: STARTER, chartType: "BAR" as const };
  // The page opens with an answer on it, not with an empty table.
  const outcome = await execute(user.id, current.id, first.sql, clientIp(await headers()));
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">SQL Studio</h1>
      <p className="mt-2 mb-6 max-w-[75ch] text-muted">Question the events of this project in SQL or plain English. Queries can read and nothing else, and stop after 5 seconds.</p>
      <Studio
        key={`${current.id}:${first.id}`} projectId={current.id} first={first} initial={outcome} queries={queries}
        columns={COLUMNS.map((c) => ({ ...c }))} metadataKeys={shape.metadataKeys} aiEnabled={Boolean(env().GEMINI_API_KEY)} canSave={!user.isDemo}
      />
    </>
  );
}
