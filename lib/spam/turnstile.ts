import "server-only";

/**
 * Server-side check of a Cloudflare Turnstile token ("are you human?") from
 * the public inquiry form. See
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 *
 * - On when TURNSTILE_SECRET_KEY is set (Vercel Preview + Production). When
 *   it isn't, every submission passes and the route logs a warning, so a
 *   deploy without the key can't take the inquiry form down.
 * - A token is single-use and expires after 5 minutes; the form fetches a
 *   fresh one after every attempt.
 * - TURNSTILE_VERIFY_URL points the e2e tests at e2e/mock-server.ts.
 */

const DEFAULT_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5_000;
/** Must match the `action` the widget is rendered with (components/inquiry/turnstile-widget.tsx). */
export const TURNSTILE_ACTION = "inquiry";
/** The customer document upload page (app/(public)/upload/[token]). */
export const TURNSTILE_DOCUMENTS_ACTION = "documents";

export type TurnstileOutcome =
  | { ok: true; skipped?: true }
  | { ok: false; reason: "missing-token" | "rejected" | "unavailable"; codes: string[] };

type SiteverifyResponse = {
  success?: boolean;
  "error-codes"?: string[];
  action?: string;
};

export function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string | null,
  idempotencyKey: string,
  expectedAction: string = TURNSTILE_ACTION
): Promise<TurnstileOutcome> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return { ok: true, skipped: true };
  if (!token) return { ok: false, reason: "missing-token", codes: [] };

  const form = new URLSearchParams({ secret, response: token, idempotency_key: idempotencyKey });
  if (remoteIp) form.set("remoteip", remoteIp);

  let body: SiteverifyResponse;
  try {
    const res = await fetch(process.env.TURNSTILE_VERIFY_URL || DEFAULT_VERIFY_URL, {
      method: "POST",
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "unavailable", codes: [`http-${res.status}`] };
    body = (await res.json()) as SiteverifyResponse;
  } catch (err) {
    const name = err instanceof Error ? err.name : "error";
    return { ok: false, reason: "unavailable", codes: [name] };
  }

  const codes = Array.isArray(body["error-codes"]) ? body["error-codes"].map(String) : [];
  if (body.success !== true) return { ok: false, reason: "rejected", codes };
  // A token made for another form on a site using the same key doesn't
  // count. (Cloudflare's test keys return an empty action, so only a
  // different, non-empty one is rejected.)
  if (body.action && body.action !== expectedAction) {
    return { ok: false, reason: "rejected", codes: ["action-mismatch"] };
  }
  return { ok: true };
}
