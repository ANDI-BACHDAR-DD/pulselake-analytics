"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { currentUser, ensureProfile } from "@/lib/auth";
import { DEMO_EMAIL } from "@/lib/demo/data";
import { seedDemo } from "@/lib/demo/seed";
import { appUrl, env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { fieldErrors, type FormState } from "@/lib/form";
import { log } from "@/lib/log";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { APP_HOME, safeNext } from "@/lib/safe-next";
import { supabaseForUser } from "@/lib/supabase/server";

const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  password: z.string().min(8, "Use at least 8 characters.").max(72, "Use at most 72 characters."),
});
const registration = credentials.extend({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(80, "Use at most 80 characters."),
});

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { error } = await (await supabaseForUser()).auth.signInWithPassword(parsed.data);
  if (error?.code === "email_not_confirmed") return { error: "Your email is not confirmed yet. Open the link in the sign-up email first." };
  if (error) return { error: "Wrong email or password. If you signed up with Google, use the Google button." };
  redirect(safeNext(form.get("next")));
}

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const parsed = registration.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { email, password, name } = parsed.data;
  const { data, error } = await (await supabaseForUser()).auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: appUrl("/auth/callback") } });
  if (error) {
    log("warn", "auth.signup_failed", { code: error.code });
    if (error.code === "weak_password") return { fields: { password: "This password is too easy to guess. Choose another one." } };
    return { error: "The account could not be created. Try again later, or open the demo to see the app." };
  }
  if (data.session) redirect(APP_HOME);
  // Supabase sends nothing when the address already has an account, so the answer covers both cases
  // without saying which one this is.
  return { success: "If this email is new, a confirmation link is on its way. Check your spam folder too. If you have used this email here before, including with Google, no email is sent: just log in." };
}

export async function loginWithGoogle(form: FormData) {
  const next = safeNext(form.get("next"));
  const { data, error } = await (await supabaseForUser()).auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: appUrl(`/auth/callback?next=${encodeURIComponent(next)}`) },
  });
  redirect(error || !data.url ? "/login?error=google" : data.url);
}

/** One click into the seeded workspace. The password never reaches the browser. */
export async function loginAsDemo(): Promise<void> {
  const problem = await openDemo();
  redirect(problem ? `/login?error=${problem}` : APP_HOME);
}

/** Returns the message to show on the login page, so a server problem never ends in a blank error page. */
async function openDemo(): Promise<"demo" | "busy" | null> {
  try {
    const password = env().DEMO_PASSWORD;
    if (!password) throw new Error("DEMO_PASSWORD is not set");
    await rateLimit("demo-login", clientIp(await headers()), 20, 3600);
    const { error } = await (await supabaseForUser()).auth.signInWithPassword({ email: DEMO_EMAIL, password });
    if (error) throw error;
    const user = await currentUser();
    if (!user?.isDemo) throw new Error("The demo login is not marked as the PulseLake demo");
    await ensureProfile(user);
    // Rebuilt at most every 6 hours: often enough that "last 24 hours" is never empty, rarely enough that one
    // visitor's work does not vanish while they look at it.
    await seedDemo({ ownerId: user.id, olderThanHours: 6 });
    return null;
  } catch (error) {
    if (error instanceof AppError) return "busy";
    log("error", "demo.login_failed", { error });
    return "demo";
  }
}

export async function logout() {
  // "local": other visitors sharing the demo account stay signed in.
  await (await supabaseForUser()).auth.signOut({ scope: "local" });
  redirect("/");
}
