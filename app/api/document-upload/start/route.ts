import { randomUUID } from "node:crypto";

import { z } from "zod";

import { checkTravelDocument, documentKeyPrefix } from "@/lib/crm/documents";
import { findOpenRequest, MAX_FILES_PER_REQUEST } from "@/lib/documents/request-token";
import { checkUploadRateLimit, clientIp } from "@/lib/spam/rate-limit";
import { TURNSTILE_DOCUMENTS_ACTION, verifyTurnstileToken } from "@/lib/spam/turnstile";
import { presignUpload } from "@/lib/storage/r2-private";
import { createServiceClient } from "@/lib/supabase/service";
import { logError, logWarn } from "@/lib/log";

/**
 * Step 1 of a customer's upload through their private link
 * (app/(public)/upload/[token]): checks the link, the "are you human?"
 * token and the per-visitor limit once for the whole batch, then hands back
 * one 5-minute upload URL per file. Files go straight to the private R2
 * bucket. Nothing is recorded until /api/document-upload/confirm.
 */

const schema = z.object({
  token: z.string(),
  batchId: z.uuid(),
  turnstileToken: z.string().optional(),
  files: z
    .array(z.object({ name: z.string().max(500), type: z.string().max(200), size: z.number() }))
    .min(1)
    .max(MAX_FILES_PER_REQUEST),
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "invalid" }, { status: 400 });

  const ip = clientIp(request.headers);
  const human = await verifyTurnstileToken(
    parsed.data.turnstileToken,
    ip,
    parsed.data.batchId,
    TURNSTILE_DOCUMENTS_ACTION
  );
  if (!human.ok) {
    logWarn("Document upload rejected: Turnstile check failed", { reason: human.reason, codes: human.codes.join(",") });
    return human.reason === "unavailable"
      ? Response.json({ ok: false, error: "verification_unavailable" }, { status: 503 })
      : Response.json({ ok: false, error: "verification_failed" }, { status: 403 });
  }

  const service = createServiceClient();
  const limit = await checkUploadRateLimit(service, ip, parsed.data.batchId);
  if (!limit.allowed) return Response.json({ ok: false, error: "rate_limited" }, { status: 429 });

  const open = await findOpenRequest(service, parsed.data.token);
  if (!open) return Response.json({ ok: false, error: "link_closed" }, { status: 410 });

  const room = MAX_FILES_PER_REQUEST - open.uploadCount;
  if (parsed.data.files.length > room) {
    return Response.json({ ok: false, error: "too_many_files", room }, { status: 400 });
  }

  const checks = parsed.data.files.map((file) => checkTravelDocument(file));
  const bad = checks.findIndex((check) => !check.ok);
  if (bad !== -1) {
    const check = checks[bad];
    return Response.json(
      { ok: false, error: "bad_file", index: bad, message: check.ok ? "" : check.error },
      { status: 400 }
    );
  }

  try {
    const uploads = await Promise.all(
      checks.map(async (check) => {
        if (!check.ok) throw new Error("unreachable");
        const key = `${documentKeyPrefix(open.contactId)}${randomUUID()}.${check.extension}`;
        return { key, contentType: check.contentType, url: await presignUpload(key, check.contentType) };
      })
    );
    return Response.json({ ok: true, uploads });
  } catch (err) {
    logError("Document upload: presign failed", err, { requestId: open.id });
    return Response.json({ ok: false, error: "storage_unavailable" }, { status: 503 });
  }
}
