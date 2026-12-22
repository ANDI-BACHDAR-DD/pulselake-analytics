import "server-only";
import { eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { asServer, asUser } from "./db/client";
import { profiles } from "./db/schema";
import { supabaseForUser } from "./supabase/server";

export type User = { id: string; email: string; name: string; isDemo: boolean };

/** Checks the token's signature. Reading the session cookie alone would trust whatever the browser sent. */
export const currentUser = cache(async (): Promise<User | null> => {
  const { data } = await (await supabaseForUser()).auth.getClaims();
  if (!data) return null;
  const { sub, email, user_metadata: meta, app_metadata: app } = data.claims as { sub: string; email?: string; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { id: sub, email: email ?? "", name: text(meta?.full_name) || text(meta?.name), isDemo: app?.demo === true && app?.app === "pulselake" };
});

/** Makes the profile on the first visit. Auth is shared with other apps, so there is no sign-up trigger. */
export const ensureProfile = (user: Pick<User, "id" | "email" | "name">) =>
  asServer((tx) => tx.execute(sql`select pulselake_private.ensure_profile(${user.id}, ${user.email}, ${user.name})`));

/** The signed-in user with their profile. Every dashboard page and action starts here. */
export const requireMember = cache(async (next = "/dashboard") => {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  const load = () => asUser(user.id, async (tx) => (await tx.select().from(profiles).where(eq(profiles.id, user.id)))[0]);
  let profile = await load();
  if (!profile) {
    await ensureProfile(user);
    profile = await load();
  }
  if (!profile) redirect("/login?error=account");
  return { user, profile };
});
