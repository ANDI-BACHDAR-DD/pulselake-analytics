import { NextResponse } from "next/server";
import { appUrl } from "@/lib/env";
import { safeNext } from "@/lib/safe-next";
import { supabaseForUser } from "@/lib/supabase/server";

/** Google sign-in and email confirmation both return here with a one-time code. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (code) {
    const { error } = await (await supabaseForUser()).auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(appUrl(safeNext(params.get("next"))));
  }
  return NextResponse.redirect(appUrl("/login?error=link"));
}
