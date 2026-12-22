"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-24">
      <h1 className="text-4xl font-bold tracking-tight">This page did not load</h1>
      <p className="mt-3 text-lg text-muted">Your data is safe. Load the page again, and if it still fails, wait a few minutes.</p>
      <Button className="mt-6" onClick={reset}>Load again</Button>
    </main>
  );
}
