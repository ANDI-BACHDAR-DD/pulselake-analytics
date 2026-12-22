import type { Metadata } from "next";
import { NewKeyForm, NewProjectForm, RevokeButton } from "@/components/dashboard/project-forms";
import { Cell, Table } from "@/components/dashboard/table";
import { requireMember } from "@/lib/auth";
import { appUrl } from "@/lib/env";
import { BUCKET_CAPACITY, DAILY_EVENTS, REFILL_PER_SECOND } from "@/lib/ingest/limits";
import { currentProject, listKeys } from "@/lib/projects";
import { formatNumber, formatUtc } from "@/lib/utils";

export const metadata: Metadata = { title: "Projects and keys" };

export default async function ProjectsPage() {
  const { user } = await requireMember("/dashboard/projects");
  const { current } = await currentProject(user.id);
  const keys = current ? await listKeys(user.id, current.id) : [];
  return (
    <div className="space-y-12">
      {current && (
        <section aria-labelledby="keys">
          <h1 id="keys" className="text-3xl font-bold tracking-tight sm:text-4xl">API keys</h1>
          <p className="mt-2 mb-6 max-w-[75ch] text-muted">For {current.name}. Up to 1,000 events per request. A project can send {formatNumber(BUCKET_CAPACITY)} events in a burst, {formatNumber(REFILL_PER_SECOND)} per second after that, and {formatNumber(DAILY_EVENTS)} per day.</p>
          <NewKeyForm projectId={current.id} endpoint={appUrl("/api/v1/ingest")} />
          <div className="mt-6">
            {keys.length === 0 ? <p className="text-muted">No keys yet.</p> : (
              <Table head={["Name", "Key", "Created (UTC)", "Last used (UTC)", "Status"]}>
                {keys.map((k) => (
                  <tr key={k.id} className={k.revokedAt ? "text-muted" : ""}>
                    <Cell>{k.name}</Cell>
                    <Cell code>{k.prefix}…</Cell>
                    <Cell>{formatUtc(k.createdAt)}</Cell>
                    <Cell>{k.lastUsedAt ? formatUtc(k.lastUsedAt) : "Never"}</Cell>
                    <Cell>{k.revokedAt ? "Revoked" : <RevokeButton id={k.id} name={k.name} />}</Cell>
                  </tr>
                ))}
              </Table>
            )}
          </div>
        </section>
      )}
      <section aria-labelledby="new-project" className="max-w-md">
        <h2 id="new-project" className="text-2xl font-bold tracking-tight">New project</h2>
        <p className="mt-1 mb-5 text-muted">One per application or environment. Each has its own keys and its own events.{user.isDemo && " In the demo, everything resets every 6 hours."}</p>
        <NewProjectForm />
      </section>
    </div>
  );
}
