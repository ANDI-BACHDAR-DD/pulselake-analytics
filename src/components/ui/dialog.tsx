"use client";

import { X } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import type { ReactNode } from "react";
import { Button } from "./button";

export function Dialog({ open, onOpenChange, trigger, title, description, children }: { open: boolean; onOpenChange: (open: boolean) => void; trigger: ReactNode; title: string; description: string; children: ReactNode }) {
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Trigger asChild>{trigger}</Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Primitive.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-paper p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <Primitive.Title className="font-display text-2xl font-bold tracking-tight">{title}</Primitive.Title>
            <Primitive.Close asChild><Button variant="ghost" size="icon" aria-label="Close" className="-mt-1 -mr-2"><X aria-hidden /></Button></Primitive.Close>
          </div>
          <Primitive.Description className="mt-1.5 text-muted">{description}</Primitive.Description>
          <div className="mt-5">{children}</div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
export const DialogClose = Primitive.Close;
