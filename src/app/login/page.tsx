import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { DemoButton, GoogleButton, LoginForm } from "@/components/auth-forms";
import { FormMessage } from "@/components/ui/field";

export const metadata: Metadata = { title: "Log in" };

const errors: Record<string, string> = {
  demo: "The demo is not available right now. Try again in a few minutes.",
  busy: "The demo was opened too many times from this network. Try again in an hour.",
  google: "Google sign-in failed. Try again, or use your email.",
  link: "This link has expired or was already used. Log in, or sign up again.",
  account: "Your profile could not be created. Try logging in again in a moment.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error, next } = await searchParams;
  const nextPath = typeof next === "string" ? next : undefined;
  return (
    <AuthCard title="Log in">
      {typeof error === "string" && errors[error] && <FormMessage>{errors[error]}</FormMessage>}
      <div className="space-y-2">
        <DemoButton className="w-full" />
        <p className="text-sm text-muted">No sign-up. You enter as the Veloce platform team, with a week of checkout telemetry already loaded.</p>
      </div>
      <hr />
      <GoogleButton next={nextPath} />
      <LoginForm next={nextPath} />
      <p className="text-muted">New here? <Link href="/signup" className="font-medium text-ink underline underline-offset-4">Create an account</Link></p>
    </AuthCard>
  );
}
