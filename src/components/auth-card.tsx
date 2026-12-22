import type { ReactNode } from "react";
import { Logo } from "./logo";

export const AuthCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="min-h-dvh px-4 py-10">
    <div className="mx-auto max-w-md">
      <Logo />
      <div className="mt-8 space-y-6 rounded-lg border bg-paper p-6 sm:p-8">
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        {children}
      </div>
    </div>
  </main>
);
