"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState } from "react";
import { createKeyAction, createProjectAction, revokeKeyAction, type KeyState } from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { Field, FormMessage, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import type { FormState } from "@/lib/form";

export function NewProjectForm() {
  const [name, setName] = useState("");
  const [state, action] = useActionState<FormState, FormData>(createProjectAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field id="name" label="Name" hint="For example: Billing API, staging" error={state.fields?.name}>{(p) => <Input value={name} onChange={(e) => setName(e.target.value)} required {...p} />}</Field>
      <Field id="retentionDays" label="Keep events for" error={state.fields?.retentionDays}>{(p) => (
        <Select defaultValue="30" {...p}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></Select>
      )}</Field>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Creating project">Create project</SubmitButton>
    </form>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be refused. The text is on screen to select by hand.
    }
  };
  return <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>{copied ? <><Check aria-hidden />Copied</> : <><Copy aria-hidden />{label}</>}</Button>;
}

export function NewKeyForm({ projectId, endpoint }: { projectId: string; endpoint: string }) {
  const [state, action] = useActionState<KeyState, FormData>(createKeyAction, {});
  const example = state.key && `curl -X POST ${endpoint} \\
  -H "Authorization: Bearer ${state.key}" \\
  -H "Content-Type: application/json" \\
  -d '{"events":[{"event_name":"order_completed","service":"order-service","endpoint":"POST /orders","status_code":201,"latency_ms":95}]}'`;
  return (
    <div className="space-y-4">
      <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
        <input type="hidden" name="projectId" value={projectId} />
        <div className="min-w-56 flex-1"><Field id="key-name" label="New key" error={state.fields?.name}>{(p) => <Input {...p} name="name" placeholder="production server" maxLength={60} />}</Field></div>
        <SubmitButton pendingText="Creating key">Create key</SubmitButton>
      </form>
      <FormMessage>{state.error}</FormMessage>
      {state.key && example && (
        <div role="status" className="space-y-4 rounded-lg border border-action bg-action-soft p-4 sm:p-5">
          <p className="font-semibold">Copy this key now. It is shown only once, because only its hash is stored.</p>
          <div className="flex flex-wrap items-center gap-3"><code className="font-code break-all">{state.key}</code><CopyButton text={state.key} label="Copy key" /></div>
          <div>
            <div className="mb-2 flex items-center justify-between gap-3"><p className="font-semibold">Try it</p><CopyButton text={example} label="Copy command" /></div>
            <pre tabIndex={0} className="overflow-x-auto rounded-md bg-deep p-4 font-code text-sm leading-relaxed text-white"><code>{example}</code></pre>
          </div>
        </div>
      )}
    </div>
  );
}

export const RevokeButton = ({ id, name }: { id: string; name: string }) => (
  <Confirm
    trigger={<Button variant="outline" size="sm">Revoke<span className="sr-only"> {name}</span></Button>}
    title={`Revoke "${name}"?`} description="Requests with this key are refused from the next one on. This cannot be undone." action="Revoke key"
    onConfirm={() => void revokeKeyAction(id)}
  />
);
