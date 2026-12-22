/** An error whose message is written for the person using the app. Anything else is hidden from them. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: { fields?: Record<string, string>; headers?: Record<string, string> } = {},
  ) {
    super(message);
  }
}

/** A limit was reached. Retry-After is in whole seconds, rounded up, so a client that waits exactly that long succeeds. */
export const tooMany = (code: string, message: string, retryAfterMs: number) =>
  new AppError(429, code, message, { headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } });
