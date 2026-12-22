import { z } from "zod";
import { AppError } from "./errors";
import { log } from "./log";

const MAX_FIELDS = 20;

function toResponse(error: unknown): { status: number; error: { code: string; message: string; fields?: Record<string, string> }; headers?: Record<string, string> } {
  if (error instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) {
      if (Object.keys(fields).length >= MAX_FIELDS) break;
      fields[issue.path.join(".") || "body"] ??= issue.message;
    }
    return { status: 422, error: { code: "INVALID_EVENTS", message: "Nothing was stored. Fix the listed fields and send the batch again.", fields } };
  }
  if (error instanceof AppError) {
    const { fields, headers } = error.extra;
    return { status: error.status, error: { code: error.code, message: error.message, ...(fields && { fields }) }, ...(headers && { headers }) };
  }
  return { status: 500, error: { code: "INTERNAL", message: "Something went wrong on our side. Send the request again in a moment." } };
}

/** Wraps a route handler with one error shape and one log line for unexpected failures. */
export const route = (name: string, handler: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
  try {
    return await handler(request);
  } catch (error) {
    const { status, headers, ...body } = toResponse(error);
    if (status >= 500) log("error", "route.failed", { route: name, requestId: request.headers.get("x-vercel-id"), error });
    return Response.json({ ok: false, ...body }, { status, headers: { "Cache-Control": "no-store", ...headers } });
  }
};

/** Reads at most `maxBytes`, whatever Content-Length claims, so an oversized body is refused before it fills memory. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const tooLarge = () => new AppError(413, "TOO_LARGE", `The body is larger than ${Math.round(maxBytes / 1024)} kB. Send fewer events per request.`);
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError(400, "INVALID_JSON", "The body is not valid JSON.");
  }
}
