import { after } from "next/server";
import type { ReactNode } from "react";
import { Nav, ProjectSwitcher } from "@/components/dashboard/nav";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/ui/submit-button";
import { requireMember } from "@/lib/auth";
import { countFiring } from "@/lib/overview";
import { currentProject } from "@/lib/projects";
import { ensureSchedules } from "@/lib/qstash";
import { logout } from "../auth/actions";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, profile } = await requireMember();
  const { all, current } = await currentProject(user.id);
  const firing = current ? await countFiring(user.id, current.id) : 0;
  after(ensureSchedules);
  return (
    <>
      <header className="border-b bg-paper">
        <div className="mx-auto max-w-6xl px-5 pt-3 sm:px-8">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Logo href="/dashboard" />
            {current && <div className="order-last w-full sm:order-none sm:w-auto"><ProjectSwitcher projects={all.map(({ id, name }) => ({ id, name }))} current={current.id} /></div>}
            <div className="ml-auto flex items-center gap-4 text-sm">
              <span className="hidden text-muted md:inline">{profile.fullName}</span>
              <form action={logout}><SubmitButton pendingText="Logging out" variant="outline" size="sm">Log out</SubmitButton></form>
            </div>
          </div>
          <div className="mt-2"><Nav firing={firing} /></div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">{children}</main>
    </>
  );
}
