import { z } from "zod";
import { AppError } from "./errors";
import { log } from "./log";

/** What a server action tells the person. Only messages written for them get through; the rest is logged. */
export function explain(action: string, error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Check what you entered.";
  log("error", "action.failed", { action, error });
  return "Something went wrong on our side. Try again in a moment.";
}
