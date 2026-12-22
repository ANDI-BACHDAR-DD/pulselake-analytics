"use client";

import { useActionState, useState } from "react";
import { login, loginAsDemo, loginWithGoogle, signup } from "@/app/auth/actions";
import type { FormState } from "@/lib/form";
import { Field, FormMessage, Input } from "./ui/field";
import { SubmitButton } from "./ui/submit-button";

export function LoginForm({ next }: { next?: string | undefined }) {
  // Controlled, because React clears a form after its action and a typo in the password should not cost the email.
  const [email, setEmail] = useState("");
  const [state, action] = useActionState<FormState, FormData>(login, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="email" label="Email" error={state.fields?.email}>{(p) => <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required {...p} />}</Field>
      <Field id="password" label="Password" error={state.fields?.password}>{(p) => <Input type="password" autoComplete="current-password" required {...p} />}</Field>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Logging in" className="w-full" variant="outline">Log in</SubmitButton>
    </form>
  );
}

export function SignupForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [state, action] = useActionState<FormState, FormData>(signup, {});
  if (state.success) return <FormMessage tone="success">{state.success}</FormMessage>;
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field id="name" label="Name" error={state.fields?.name}>{(p) => <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required {...p} />}</Field>
      <Field id="email" label="Email" error={state.fields?.email}>{(p) => <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required {...p} />}</Field>
      <Field id="password" label="Password" hint="At least 8 characters." error={state.fields?.password}>{(p) => <Input type="password" autoComplete="new-password" required {...p} />}</Field>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Creating account" className="w-full">Create account</SubmitButton>
    </form>
  );
}

export const GoogleButton = ({ next }: { next?: string | undefined }) =>
  process.env.NEXT_PUBLIC_GOOGLE_LOGIN === "true" ? (
    <form action={loginWithGoogle}>
      <input type="hidden" name="next" value={next ?? ""} />
      <SubmitButton pendingText="Opening Google" variant="outline" className="w-full">Continue with Google</SubmitButton>
    </form>
  ) : null;

export const DemoButton = ({ size, className }: { size?: "default" | "lg"; className?: string }) => (
  <form action={loginAsDemo}><SubmitButton pendingText="Preparing the demo" {...(size && { size })} {...(className && { className })}>Open the live demo</SubmitButton></form>
);
