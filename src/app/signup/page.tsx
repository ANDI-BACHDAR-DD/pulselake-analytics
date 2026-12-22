import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { GoogleButton, SignupForm } from "@/components/auth-forms";

export const metadata: Metadata = { title: "Create an account" };

export default function SignupPage() {
  return (
    <AuthCard title="Create an account">
      <p className="text-muted">Only want to look around? The <Link href="/login" className="font-medium text-ink underline underline-offset-4">demo workspace</Link> needs no account.</p>
      <GoogleButton />
      <SignupForm />
      <p className="text-muted">Already have an account? <Link href="/login" className="font-medium text-ink underline underline-offset-4">Log in</Link></p>
    </AuthCard>
  );
}
