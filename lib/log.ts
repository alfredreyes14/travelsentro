/**
 * The one place app code writes to the console (ESLint's no-console rule
 * enforces this for app/, actions/ and lib/).
 *
 * Vercel keeps these logs, and staff with dashboard access can read them, so
 * nothing written here may carry a customer's email, phone number, name or
 * message text:
 *
 * - Callers say what happened in `event` (a fixed string) and identify the
 *   record with IDs in `context` (contact ID, quote number, storage key).
 *   Never put a name, email, phone number or free text in `context`.
 * - Errors are reduced to their name, code, HTTP status, a redacted message
 *   and stack frames. Everything else on the error object is dropped on
 *   purpose: Postgres puts row values in `details` ("Failing row contains
 *   (...)"), and HTTP clients attach request and response bodies.
 * - Strings are passed through `redact()` as a safety net for values that
 *   end up inside error messages (an email in a Resend error, a phone number
 *   in an SMS provider error, a quoted value in a Postgres error).
 *
 * Safe to import from client components: no server-only dependencies.
 */

export type LogValue = string | number | boolean | null | undefined;
export type LogContext = Record<string, LogValue>;

const MAX_MESSAGE_LENGTH = 500;
const MAX_STACK_FRAMES = 6;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
// A run of digits with phone-style separators, not glued to a word or a
// UUID segment. Only replaced when it holds 7+ digits (see redact()).
const DIGIT_RUN = /(?<![\w-])\+?\d[\d ().-]*\d(?![\w-])/g;
// Postgres error text that quotes column values.
const FAILING_ROW = /Failing row contains \(.*\)/g;
const KEY_VALUE = /Key \((.*?)\)=\(.*\)/g;
// `invalid input syntax for type uuid: "..."`, `invalid input value for enum x: "..."`.
const QUOTED_INPUT = /: "(?:[^"\\]|\\.)*"/g;

/** Removes emails, phone-like numbers and quoted Postgres values from text. */
export function redact(text: string): string {
  return text
    .replace(FAILING_ROW, "Failing row contains ([redacted])")
    .replace(KEY_VALUE, "Key ($1)=([redacted])")
    .replace(QUOTED_INPUT, ': "[redacted]"')
    .replace(EMAIL, "[email]")
    .replace(DIGIT_RUN, (match) =>
      (match.match(/\d/g)?.length ?? 0) >= 7 ? "[number]" : match
    );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export type DescribedError = {
  name?: string;
  code?: string | number;
  status?: number;
  message?: string;
  stack?: string;
  cause?: DescribedError;
};

/**
 * A log-safe summary of anything thrown or returned as an error: an Error,
 * a Supabase PostgrestError / AuthError / StorageError, a Resend error
 * object, or a plain string.
 */
export function describeError(err: unknown, depth = 0): DescribedError {
  if (err === null || err === undefined) return {};
  if (typeof err !== "object") {
    return { message: truncate(redact(String(err)), MAX_MESSAGE_LENGTH) };
  }

  const source = err as Record<string, unknown>;
  const described: DescribedError = {};

  if (typeof source.name === "string" && source.name !== "Error") {
    described.name = source.name;
  }
  if (typeof source.code === "string" || typeof source.code === "number") {
    described.code = typeof source.code === "string" ? redact(source.code) : source.code;
  }
  const status = source.status ?? source.statusCode;
  if (typeof status === "number") described.status = status;
  if (typeof source.message === "string" && source.message) {
    described.message = truncate(redact(source.message), MAX_MESSAGE_LENGTH);
  }

  if (err instanceof Error && typeof err.stack === "string") {
    // Frames only: the stack's first line repeats the (unredacted) message.
    const frames = err.stack
      .split("\n")
      .filter((line) => line.trimStart().startsWith("at "))
      .slice(0, MAX_STACK_FRAMES)
      .map((line) => redact(line.trim()));
    if (frames.length > 0) described.stack = frames.join("\n");
  }

  if (err instanceof Error && err.cause !== undefined && depth < 2) {
    described.cause = describeError(err.cause, depth + 1);
  }

  if (Object.keys(described).length === 0) {
    described.message = "(error with no message)";
  }
  return described;
}

function safeContext(context: LogContext | undefined): LogContext {
  const safe: LogContext = {};
  for (const [key, value] of Object.entries(context ?? {})) {
    safe[key] = typeof value === "string" ? truncate(redact(value), MAX_MESSAGE_LENGTH) : value;
  }
  return safe;
}

/** Logs a failure. `err` is optional, for failures that have no error object. */
export function logError(event: string, err?: unknown, context?: LogContext): void {
  const fields: Record<string, unknown> = safeContext(context);
  if (err !== undefined) fields.error = describeError(err);
  // eslint-disable-next-line no-console -- the one sanctioned console call site
  console.error(event, fields);
}

/** Logs something unexpected that didn't fail the request. */
export function logWarn(event: string, context?: LogContext): void {
  // eslint-disable-next-line no-console -- the one sanctioned console call site
  console.warn(event, safeContext(context));
}

/** Logs a run summary or diagnostic: counts, flags and IDs only. */
export function logInfo(event: string, context?: LogContext): void {
  // eslint-disable-next-line no-console -- the one sanctioned console call site
  console.log(event, safeContext(context));
}
