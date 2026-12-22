type Level = "info" | "warn" | "error";

/**
 * What to record about an error. Drizzle's "Failed query" message repeats every parameter, which can be thousands of
 * events or a person's email, and hides what PostgreSQL said. Its cause has the real reason and no data.
 */
function describe(error: unknown) {
  if (!(error instanceof Error)) return { error: String(error) };
  const source = error.cause instanceof Error ? error.cause : error;
  return { error: source.message, code: (source as { code?: string }).code, stack: source.stack };
}

/** One JSON object per line, so Vercel can filter on any field. Never pass secrets, payloads or tokens. */
export function log(level: Level, event: string, data: Record<string, unknown> = {}) {
  const { error, ...rest } = data;
  console[level](JSON.stringify({ level, event, at: new Date().toISOString(), ...rest, ...(error !== undefined && describe(error)) }));
}
