"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { selectProject } from "@/app/dashboard/actions";

const LINKS = [{ href: "/dashboard", label: "Overview" }, { href: "/dashboard/logs", label: "Logs" }, { href: "/dashboard/sql", label: "SQL Studio" }, { href: "/dashboard/alerts", label: "Alerts" }, { href: "/dashboard/storage", label: "Storage" }, { href: "/dashboard/projects", label: "Projects and keys" }];

/** `firing` is the number of open incidents. */
export function Nav({ firing }: { firing: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Workspace" className="-mb-px flex gap-6 overflow-x-auto">
      {LINKS.map(({ href, label }) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className="border-b-2 border-transparent py-2.5 font-medium whitespace-nowrap text-muted hover:text-ink aria-[current=page]:border-action aria-[current=page]:text-ink">
          {label}
          {href === "/dashboard/alerts" && firing > 0 && <span className="num ml-1.5 rounded-full bg-buoy px-2 py-0.5 text-xs font-bold text-white">{firing}<span className="sr-only"> firing</span></span>}
        </Link>
      ))}
    </nav>
  );
}

/** Submits itself on change. The button is there for the moment before JavaScript has loaded. */
export function ProjectSwitcher({ projects, current }: { projects: { id: string; name: string }[]; current: string }) {
  return (
    <form action={selectProject} className="min-w-0">
      <label className="sr-only" htmlFor="project">Project</label>
      <select id="project" name="project" key={current} defaultValue={current} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="h-9 w-full max-w-72 truncate rounded-md border border-[#7b929c] bg-paper px-2.5 text-sm font-medium">
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <noscript><button type="submit">Show</button></noscript>
    </form>
  );
}
