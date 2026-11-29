import { z } from "zod";

import {
  isAllowedTravelDocumentType,
  isDocumentKeyForContact,
  MAX_DOCUMENT_BYTES,
  sanitizeFileName,
} from "@/lib/crm/documents";
import { findOpenRequest, MAX_FILES_PER_REQUEST } from "@/lib/documents/request-token";
import { deletePrivateObject, headObject } from "@/lib/storage/r2-private";
import { createServiceClient } from "@/lib/supabase/service";
import { logError } from "@/lib/log";

/**
 * Step 2 of a customer's upload: records one file on their lead. The size
 * and type come from the stored object, not the browser; a file that lied
 * in step 1 is deleted. Each file counts against the link's 20-file limit
 * (use_document_request, atomic). Logged in the activity log.
 */

const schema = z.object({
  token: z.string(),
  key: z.string().max(300),
  fileName: z.string().max(500),
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "invalid" }, { status: 400 });

  const service = createServiceClient();
  const open = await findOpenRequest(service, parsed.data.token);
  if (!open) return Response.json({ ok: false, error: "link_closed" }, { status: 410 });

  const { key } = parsed.data;
  if (!isDocumentKeyForContact(key, open.contactId)) {
    return Response.json({ ok: false, error: "invalid" }, { status: 400 });
  }

  // A double submit of a file that's already recorded is a success.
  const { data: existing } = await service.from("contact_documents").select("id").eq("storage_key", key).maybeSingle();
  if (existing) return Response.json({ ok: true });

  let stored: Awaited<ReturnType<typeof headObject>>;
  try {
    stored = await headObject(key);
  } catch (err) {
    logError("Document upload: head failed", err, { requestId: open.id });
    return Response.json({ ok: false, error: "storage_unavailable" }, { status: 503 });
  }
  if (!stored) return Response.json({ ok: false, error: "not_uploaded" }, { status: 400 });

  const remove = () =>
    deletePrivateObject(key).catch((err) => logError("Orphaned private object", err, { storageKey: key }));

  if (!isAllowedTravelDocumentType(stored.contentType) || stored.size <= 0 || stored.size > MAX_DOCUMENT_BYTES) {
    await remove();
    return Response.json({ ok: false, error: "bad_file" }, { status: 400 });
  }

  const { data: counted, error: countError } = await service.rpc("use_document_request", {
    p_request_id: open.id,
    p_max: MAX_FILES_PER_REQUEST,
  });
  if (countError || counted !== true) {
    await remove();
    return Response.json({ ok: false, error: "link_closed" }, { status: 410 });
  }

  const { data: row, error } = await service
    .from("contact_documents")
    .insert({
      contact_id: open.contactId,
      kind: "travel",
      request_id: open.id,
      uploaded_by_customer: true,
      file_name: sanitizeFileName(parsed.data.fileName),
      storage_key: key,
      content_type: stored.contentType,
      size_bytes: stored.size,
    })
    .select("id")
    .single();
  if (error || !row) {
    logError("Document upload: insert failed", error, { requestId: open.id });
    await remove();
    return Response.json({ ok: false, error: "failed" }, { status: 500 });
  }

  const { error: logErr } = await service.from("activity_log").insert({
    actor_id: null,
    actor_name: "Customer (upload link)",
    action: "customer_upload",
    contact_ids: [open.contactId],
    details: { document_id: row.id, request_id: open.id },
  });
  if (logErr) logError("Activity log write failed", logErr, { action: "customer_upload" });

  return Response.json({ ok: true });
}
