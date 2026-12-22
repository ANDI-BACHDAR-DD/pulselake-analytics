import type { z } from "zod";

export type FormState = { error?: string; success?: string; fields?: Record<string, string> };

/** First message per field, keyed by the input's name. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
  return fields;
}
