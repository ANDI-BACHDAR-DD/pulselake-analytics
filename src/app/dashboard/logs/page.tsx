import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageTitle } from "@/components/dashboard/section";
import { LogFilters } from "@/components/logs/filters";
import { LogTable } from "@/components/logs/log-table";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/auth";
import { pgCode } from "@/lib/db/client";
import { findLogs, type LogPage } from "@/lib/logs";
import { filterSchema, logsHref } from "@/lib/logs-filter";
import { currentProject } from "@/lib/projects";

export const metadata: Metadata = { title: "Logs" };

export default async function LogsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember("/dashboard/logs");
  const { current } = await currentProject(user.id);
  if (!current) redirect("/dashboard/projects");
  const filter = filterSchema.parse(await searchParams);
  const page = await findLogs(user.id, current.id, filter).catch((error: unknown): LogPage | null => {
    if (pgCode(error) === "57014") return null;
    throw error;
  });
  return (
    <div className="space-y-6">
      <PageTitle title="Logs" intro="Every event of this project, newest first. Select one to see all it carries. All times are UTC." />
      {/* The key gives the form fresh values after the back button or a link such as "this user's events". */}
      <LogFilters key={logsHref(filter)} filter={filter} services={page?.services ?? []} />
      {!page ? <p role="alert" className="rounded-lg bg-buoy-soft p-4 text-buoy">This search took too long and was stopped. Choose a shorter period or a service.</p>
        : page.entries.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-10 text-muted">No events match. Try a longer period or fewer filters. <Link href="/dashboard/logs?period=all" className="font-medium text-ink underline underline-offset-4">Show all events</Link></p>
        : <LogTable entries={page.entries} filter={filter} />}
      {page && (page.next || filter.before) && (
        <div className="flex gap-3">
          {filter.before && <Button asChild variant="outline"><Link href={logsHref(filter)}>Back to newest</Link></Button>}
          {page.next && <Button asChild variant="outline"><Link href={logsHref(filter, { before: page.next })}>Older events</Link></Button>}
        </div>
      )}
    </div>
  );
}
