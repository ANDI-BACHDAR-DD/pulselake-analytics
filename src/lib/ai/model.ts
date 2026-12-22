import "server-only";
import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { DEFAULT_AI_MODEL, FALLBACK_AI_MODEL } from "./text-to-sql";

/** The key is read when a question is asked, so everything else works on a deployment without one. */
export function geminiModels(): LanguageModel[] {
  const { GEMINI_API_KEY: apiKey, GEMINI_MODEL: main = DEFAULT_AI_MODEL } = env();
  if (!apiKey) throw new AppError(503, "AI_DISABLED", "The AI assistant is not switched on for this deployment.");
  const google = createGoogle({ apiKey });
  return [...new Set([main, FALLBACK_AI_MODEL])].map((id) => google(id));
}
