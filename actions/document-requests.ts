"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getSiteOrigin } from "@/actions/auth";
import { addLeadFromChat, matchChatToLead } from "@/actions/messenger-todo";
import type { ActionResult } from "@/lib/action-result";
import { requireModule } from "@/lib/auth/dal";
import { newRequestToken, REQUEST_VALID_DAYS, uploadPath } from "@/lib/documents/request-token";
import { logActivity } from "@/lib/privacy/activity";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/**
 * "Request documents": a private link staff send a customer so passport
 * copies and visa documents go straight into the lead's private storage
 * instead of Messenger or email. See
 * supabase/migrations/20261129140000_travel_document_uploads.sql.
 */

const ERROR = "Something went wrong creating the link. Please try again.";
const idSchema = z.uuid();

export type DocumentLinkResult =
  | { ok: true; url: string; expiresAt: string; contactId: string }
  | { ok: false; error: string };

async function createLink(contactId: string): Promise<DocumentLinkResult> {
  const profile = await requireModule("leads", "update");
  if (!idSchema.safeParse(contactId).success) return { ok: false, error: ERROR };

  const supabase = await createClient();
  const { token, hash } = newRequestToken();
  const expiresAt = new Date(Date.now() + REQUEST_VALID_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase.from("document_requests").insert({
    contact_id: contactId,
    token_hash: hash,
    expires_at: expiresAt,
    created_by: profile.id,
    created_by_name: profile.name,
  });
  if (error) {
    logError("createDocumentRequest failed", error, { contactId });
    return { ok: false, error: ERROR };
  }

  await logActivity(supabase, "request_documents", [contactId]);
  revalidatePath(`/admin/crm/${contactId}`);
  return { ok: true, url: `${await getSiteOrigin()}${uploadPath(token)}`, expiresAt, contactId };
}

/** From a lead's page. Needs Leads Edit. */
export async function createDocumentRequest(contactId: string): Promise<DocumentLinkResult> {
  return createLink(contactId);
}

/**
 * From an unmatched Messenger chat: matches the chat to `contactId` when
 * given (a likely lead staff picked), otherwise adds the person as a new
 * lead first, then creates the link.
 */
export async function requestDocumentsFromChat(
  psid: string,
  contactId: string | null
): Promise<DocumentLinkResult> {
  if (contactId) {
    const matched = await matchChatToLead(psid, contactId);
    if (!matched.ok) return { ok: false, error: matched.error };
    return createLink(contactId);
  }
  const added = await addLeadFromChat(psid);
  if (!added.ok) return { ok: false, error: added.error };
  return createLink(added.id);
}

/** Turns a link off at once, e.g. if it was sent to the wrong person. */
export async function disableDocumentRequest(requestId: string): Promise<ActionResult> {
  await requireModule("leads", "update");
  if (!idSchema.safeParse(requestId).success) return { ok: false, error: ERROR };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("document_requests")
    .update({ disabled_at: new Date().toISOString() })
    .eq("id", requestId)
    .is("disabled_at", null)
    .select("contact_id");
  if (error) {
    logError("disableDocumentRequest failed", error, { requestId });
    return { ok: false, error: "Something went wrong turning the link off. Please try again." };
  }
  if (data?.[0]) revalidatePath(`/admin/crm/${data[0].contact_id}`);
  return { ok: true };
}

const dateSchema = z.union([z.null(), z.iso.date()]);

/** Travel documents are deleted 30 days after this date. Needs Leads Edit. */
export async function updateTripEndDate(contactId: string, date: string | null): Promise<ActionResult> {
  await requireModule("leads", "update");
  const parsed = dateSchema.safeParse(date);
  if (!idSchema.safeParse(contactId).success || !parsed.success) {
    return { ok: false, error: "Please pick a valid date." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .update({ trip_end_date: parsed.data })
    .eq("id", contactId)
    .select("id");
  if (error || !data?.length) {
    logError("updateTripEndDate failed", error, { contactId });
    return { ok: false, error: "Something went wrong saving the date. Please try again." };
  }
  revalidatePath(`/admin/crm/${contactId}`);
  return { ok: true };
}
