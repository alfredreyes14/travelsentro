import { after } from "next/server";
import { createElement } from "react";

import { AutoReplyEmail } from "@/components/email/auto-reply-email";
import { inquiryRequestSchema } from "@/lib/crm/inquiry-schema";
import { sendInternalNotificationEmails } from "@/lib/crm/notify-staff";
import { FROM_EMAIL, resend } from "@/lib/resend";
import { checkInquiryRateLimit, clientIp, INQUIRY_WINDOW_SECONDS } from "@/lib/spam/rate-limit";
import { verifyTurnstileToken } from "@/lib/spam/turnstile";
import { createServiceClient } from "@/lib/supabase/service";
import { logError, logWarn } from "@/lib/log";

/**
 * This project's first Route Handler (D-01) -- the single write path every
 * public inquiry submission goes through. Validates + honeypot-checks the
 * request, calls record_inquiry() (03-01) to atomically/idempotently upsert
 * a contact + inquiry row, then -- gated on the RPC's `is_new` flag, per
 * AUTO-03 -- schedules the auto-reply email (AUTO-01) and internal staff
 * notification (AUTO-02) via next/server's
 * `after` so a redelivered/duplicate requestId never double-sends. The
 * customer's response is never delayed or failed by a slow/failing side
 * effect (D-02): every side effect is scheduled, never awaited, inside the
 * `after` callback.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = inquiryRequestSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json(
      { ok: false, errors: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Honeypot (Security Domain V13): a filled _gotcha field is silently
  // accepted with a fake-success response -- no write, no distinguishing
  // signal returned to help a bot detect it was caught.
  if (parsed.data._gotcha) {
    return Response.json({ ok: true });
  }

  // Spam protection, cheapest rejection first: the Turnstile "are you
  // human?" token, then the per-visitor rate limit (5 an hour). Both run
  // before anything is written or emailed. Logs carry only error codes.
  const ip = clientIp(request.headers);
  const human = await verifyTurnstileToken(
    parsed.data.turnstileToken,
    ip,
    parsed.data.requestId
  );
  if (!human.ok) {
    logWarn("Inquiry rejected: Turnstile check failed", {
      reason: human.reason,
      codes: human.codes.join(","),
    });
    return human.reason === "unavailable"
      ? Response.json({ ok: false, error: "verification_unavailable" }, { status: 503 })
      : Response.json({ ok: false, error: "verification_failed" }, { status: 403 });
  }
  if (human.skipped) {
    logWarn("Inquiry accepted without a Turnstile check: TURNSTILE_SECRET_KEY is not set");
  }

  // record_inquiry() and check_inquiry_rate_limit() are service-role only,
  // so the checks above can't be skipped by calling them with the public key.
  const supabase = createServiceClient();

  const limit = await checkInquiryRateLimit(supabase, ip, parsed.data.requestId);
  if (!limit.allowed) {
    return Response.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(INQUIRY_WINDOW_SECONDS) } }
    );
  }
  if (limit.failedOpen) {
    logError("Inquiry rate limit check failed; submission allowed");
  }
  const { data, error } = await supabase.rpc("record_inquiry", {
    p_request_id: parsed.data.requestId,
    p_email: parsed.data.email,
    p_name: parsed.data.name,
    p_phone: parsed.data.phone,
    p_message: parsed.data.message,
    p_package_id: parsed.data.packageId ?? null,
  });

  if (error || !data?.[0]) {
    logError("record_inquiry failed", error);
    return Response.json({ ok: false }, { status: 500 });
  }

  const { contact_id, is_new } = data[0];

  if (is_new) {
    // AUTO-01: customer auto-reply, best-effort, never blocks the response.
    after(async () => {
      try {
        const result = await resend.emails.send({
          from: FROM_EMAIL,
          to: parsed.data.email,
          subject: "We've received your inquiry",
          react: createElement(AutoReplyEmail, {
            name: parsed.data.name,
            packageName: parsed.data.packageName,
          }),
        });
        if (result.error) {
          logError("Auto-reply email failed", result.error, { contactId: contact_id });
        }
      } catch (err) {
        logError("Auto-reply email failed", err, { contactId: contact_id });
      }
    });

    // AUTO-02: internal staff notification, bcc fan-out (D-06/T-03-09).
    after(async () => {
      const crmUrl = `${new URL(request.url).origin}/admin/crm/${contact_id}`;
      await sendInternalNotificationEmails({
        name: parsed.data.name,
        email: parsed.data.email,
        phone: parsed.data.phone,
        message: parsed.data.message,
        packageName: parsed.data.packageName,
        crmUrl,
      });
    });
  }

  return Response.json({ ok: true });
}
