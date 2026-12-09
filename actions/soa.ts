"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createElement } from "react";
import { z } from "zod";

import { requireModule } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  previousSoaFormSchema,
  soaFormSchema,
  type PreviousSoaFormValues,
  FEE_TYPES,
  type SoaFee,
  type SoaFormValues,
  type SoaTax,
} from "@/components/admin/soa/soa-form-schema";
import { costLinesToRow, costTotal, costsFormSchema, type CostsFormValues } from "@/lib/soa/costs";
import { SOA_STATUSES, type SoaStatus } from "@/lib/soa/status";
import { SoaEmail } from "@/components/email/soa-email";
import {
  MAX_DOCUMENT_BYTES,
  checkDocument,
  isAllowedDocumentType,
  sanitizeFileName,
} from "@/lib/crm/documents";
import { FROM_EMAIL, resend } from "@/lib/resend";
import { fetchSoaForPdf } from "@/lib/pdf/soa-pdf";
import { buildSoaAttachment } from "@/lib/soa/attachment";
import { SOA_FILE_PREFIX, isSoaFileKey, type SoaFileChange } from "@/lib/soa/files";
import { previousSoaValuesToRow, soaValuesToRow } from "@/lib/soa/soa-row";
import { soaEmailSchema, type SoaEmailValues } from "@/lib/soa/email-schema";
import {
  deletePrivateObject,
  headObject,
  presignUpload,
} from "@/lib/storage/r2-private";
import { getSiteOrigin } from "@/actions/auth";
import { loadQuotePrefill } from "@/lib/soa/quote-prefill";
import { loadActivePaymentOptions } from "@/lib/payment-options/load";
import type { SoaQuotePrefill } from "@/lib/soa/quote-mapping";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";
const INVALID_MESSAGE =
  "Some fields are invalid. Please review the form and try again.";
const UPLOAD_ERROR_MESSAGE =
  "Something went wrong uploading that file. Please try again.";
const SEND_ERROR_MESSAGE = "Couldn't send the email. Please try again.";
const GONE_MESSAGE = "That statement no longer exists or was deleted.";

/**
 * The one-booking-per-trip rule (20261215120000_one_booking_per_trip.sql):
 * a B2C lead can't have two confirmed SOAs for the same service, package
 * and departure date. `details` is the other SOA's number.
 */
function duplicateBookingMessage(
  error: { hint?: string | null; details?: string | null } | null
): string | null {
  if (error?.hint !== "duplicate_booking") return null;
  const other = error.details ? ` (${error.details})` : "";
  return `This lead already has a confirmed booking for this trip${other}: same service, package and departure date. Update that SOA instead of confirming a second one.`;
}

const idSchema = z.uuid();

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Every contact page can show SOAs, so any link change refreshes them all. */
function revalidateSoa(id?: string) {
  revalidatePath("/admin/soa");
  revalidatePath("/admin/receipts", "layout");
  if (id) revalidatePath(`/admin/soa/${id}`);
  revalidatePath("/admin/crm/[id]", "page");
}

const removeStored = (key: string) =>
  deletePrivateObject(key).catch((err) =>
    logError("Orphaned private object", err, { storageKey: key })
  );

// ---------------------------------------------------------------------------
// Attached file (previous SOAs)
// ---------------------------------------------------------------------------

export type SoaUploadStart =
  | { ok: true; url: string; key: string; contentType: string }
  | { ok: false; error: string };

/**
 * Step 1 of attaching a file: checks the file's claimed type and size and
 * hands back a URL the browser PUTs it to (straight to R2 -- Vercel caps
 * request bodies at 4.5 MB). Saving the SOA records it (step 2).
 */
export async function createSoaFileUpload(file: {
  name: string;
  type: string;
  size: number;
}): Promise<SoaUploadStart> {
  await requireModule("soa", ["create", "update"]);

  const checked = checkDocument({
    name: String(file?.name ?? ""),
    type: String(file?.type ?? ""),
    size: Number(file?.size),
  });
  if (!checked.ok) return checked;

  const key = `${SOA_FILE_PREFIX}${randomUUID()}.${checked.extension}`;
  try {
    const url = await presignUpload(key, checked.contentType);
    return { ok: true, url, key, contentType: checked.contentType };
  } catch (err) {
    logError("createSoaFileUpload failed", err);
    return { ok: false, error: UPLOAD_ERROR_MESSAGE };
  }
}

type FilePatch = {
  file_storage_key: string | null;
  file_name: string | null;
  file_content_type: string | null;
  file_size_bytes: number | null;
};

const NO_FILE: FilePatch = {
  file_storage_key: null,
  file_name: null,
  file_content_type: null,
  file_size_bytes: null,
};

/**
 * Step 2: the size and type come from the stored object itself, not from
 * the browser, so a file that lied in step 1 is deleted instead of kept.
 */
async function verifyUploadedFile(
  change: Extract<SoaFileChange, { action: "replace" }>
): Promise<{ ok: true; patch: FilePatch } | { ok: false; error: string }> {
  if (typeof change.key !== "string" || !isSoaFileKey(change.key)) {
    return { ok: false, error: UPLOAD_ERROR_MESSAGE };
  }

  let stored: Awaited<ReturnType<typeof headObject>>;
  try {
    stored = await headObject(change.key);
  } catch (err) {
    logError("verifyUploadedFile head failed", err);
    return { ok: false, error: UPLOAD_ERROR_MESSAGE };
  }
  if (!stored) {
    return { ok: false, error: "The file upload didn't finish. Please try again." };
  }
  if (
    !isAllowedDocumentType(stored.contentType) ||
    stored.size <= 0 ||
    stored.size > MAX_DOCUMENT_BYTES
  ) {
    await removeStored(change.key);
    return {
      ok: false,
      error: "That file isn't an allowed type or is larger than 20 MB.",
    };
  }

  return {
    ok: true,
    patch: {
      file_storage_key: change.key,
      file_name: sanitizeFileName(String(change.fileName ?? "")),
      file_content_type: stored.contentType,
      file_size_bytes: stored.size,
    },
  };
}

// ---------------------------------------------------------------------------
// Quote -> SOA
// ---------------------------------------------------------------------------

/**
 * The SOA fields a linked quote fills in (description, travel dates,
 * package, line items...). pax sets the quantity of the package line.
 */
export async function getSoaQuotePrefill(
  quoteId: string,
  pax?: number
): Promise<(ActionResult & { prefill?: SoaQuotePrefill })> {
  await requireModule("soa", ["create", "update"]);
  if (!idSchema.safeParse(quoteId).success) {
    return { ok: false, error: "That quote no longer exists." };
  }
  const safePax =
    typeof pax === "number" && Number.isInteger(pax) && pax > 0 && pax < 10000 ? pax : undefined;

  const supabase = await createClient();
  const prefill = await loadQuotePrefill(supabase, quoteId, safePax);
  if (!prefill) {
    return { ok: false, error: "Couldn't read that quote. Please fill in the SOA by hand." };
  }
  return { ok: true, prefill };
}

// ---------------------------------------------------------------------------
// Create / update / delete
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Taxes
// ---------------------------------------------------------------------------

const TAX_CHANGED_MESSAGE =
  "A tax on this statement changed on the Taxes & Fees settings page. Refresh the page and check the total.";

/**
 * The taxes an SOA is saved with come from the database, not the browser:
 * a tax already on this SOA keeps its saved rate; a newly ticked tax takes
 * the current rate from the tax settings. An unknown or inactive tax fails.
 */
async function resolveTaxes(
  supabase: Supabase,
  requested: SoaTax[],
  saved: SoaTax[]
): Promise<{ ok: true; taxes: SoaTax[] } | { ok: false; error: string }> {
  const ids = [...new Set(requested.map((t) => t.taxId))];
  const newIds = ids.filter((id) => !saved.some((t) => t.taxId === id));

  let current: Array<{ id: string; name: string; rate: number }> = [];
  if (newIds.length > 0) {
    const { data, error } = await supabase
      .from("taxes")
      .select("id, name, rate")
      .in("id", newIds.filter((id) => idSchema.safeParse(id).success))
      .eq("is_active", true);
    if (error) {
      logError("resolveTaxes failed", error);
      return { ok: false, error: GENERIC_ERROR_MESSAGE };
    }
    current = data ?? [];
  }

  const taxes: SoaTax[] = [];
  for (const id of ids) {
    const kept = saved.find((t) => t.taxId === id);
    const fresh = current.find((t) => t.id === id);
    if (kept) taxes.push(kept);
    else if (fresh) taxes.push({ taxId: fresh.id, name: fresh.name, rate: Number(fresh.rate) });
    else return { ok: false, error: TAX_CHANGED_MESSAGE };
  }
  return { ok: true, taxes };
}

// ---------------------------------------------------------------------------
// Fees
// ---------------------------------------------------------------------------

const FEE_CHANGED_MESSAGE =
  "A fee on this statement changed on the Taxes & Fees settings page. Refresh the page and check the total.";

const feeTypeSchema = z.enum(FEE_TYPES);

/**
 * Same rule as taxes: a fee already on this SOA keeps how it was saved; a
 * newly ticked fee takes its current type and value from the settings. An
 * unknown or inactive fee fails.
 */
async function resolveFees(
  supabase: Supabase,
  requested: SoaFee[],
  saved: SoaFee[]
): Promise<{ ok: true; fees: SoaFee[] } | { ok: false; error: string }> {
  const ids = [...new Set(requested.map((f) => f.feeId))];
  const newIds = ids.filter((id) => !saved.some((f) => f.feeId === id));

  let current: Array<{ id: string; name: string; fee_type: string; value: number }> = [];
  if (newIds.length > 0) {
    const { data, error } = await supabase
      .from("fees")
      .select("id, name, fee_type, value")
      .in("id", newIds.filter((id) => idSchema.safeParse(id).success))
      .eq("is_active", true);
    if (error) {
      logError("resolveFees failed", error);
      return { ok: false, error: GENERIC_ERROR_MESSAGE };
    }
    current = data ?? [];
  }

  const fees: SoaFee[] = [];
  for (const id of ids) {
    const kept = saved.find((f) => f.feeId === id);
    const fresh = current.find((f) => f.id === id);
    const freshType = fresh ? feeTypeSchema.safeParse(fresh.fee_type) : null;
    if (kept) fees.push(kept);
    else if (fresh && freshType?.success)
      fees.push({ feeId: fresh.id, name: fresh.name, type: freshType.data, value: Number(fresh.value) });
    else return { ok: false, error: FEE_CHANGED_MESSAGE };
  }
  return { ok: true, fees };
}

/**
 * Validates the form, swaps in the trusted taxes and fees, and validates
 * again -- installments must still add up to the total with the real rates.
 */
async function prepareSoaValues(
  supabase: Supabase,
  values: SoaFormValues,
  saved: { taxes: SoaTax[]; fees: SoaFee[] }
): Promise<{ ok: true; values: SoaFormValues } | { ok: false; error: string }> {
  const parsed = soaFormSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  const resolvedTaxes = await resolveTaxes(supabase, parsed.data.taxes, saved.taxes);
  if (!resolvedTaxes.ok) return resolvedTaxes;
  const resolvedFees = await resolveFees(supabase, parsed.data.fees, saved.fees);
  if (!resolvedFees.ok) return resolvedFees;

  const reparsed = soaFormSchema.safeParse({
    ...parsed.data,
    taxes: resolvedTaxes.taxes,
    fees: resolvedFees.fees,
  });
  if (!reparsed.success) {
    return {
      ok: false,
      error:
        "A tax or fee on this statement changed on the Taxes & Fees settings page. Refresh the page and check the total.",
    };
  }

  const paymentTermsId = await resolvePaymentTermsId(supabase, reparsed.data.paymentTermsId);
  if (paymentTermsId === null) return { ok: false, error: GENERIC_ERROR_MESSAGE };
  return { ok: true, values: { ...reparsed.data, paymentTermsId } };
}

/**
 * The picked payment terms, if they still exist ("" if not or none picked).
 * It's only a link back to the settings: the wording is saved on the SOA
 * either way. null = the check itself failed.
 */
async function resolvePaymentTermsId(
  supabase: Supabase,
  id: string | undefined
): Promise<string | null> {
  if (!id || !idSchema.safeParse(id).success) return "";
  const { data, error } = await supabase
    .from("payment_terms")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    logError("resolvePaymentTermsId failed", error);
    return null;
  }
  return data?.id ?? "";
}

const savedTaxesSchema = z.array(
  z.object({ taxId: z.string(), name: z.string(), rate: z.number() })
);

const savedFeesSchema = z.array(
  z.object({ feeId: z.string(), name: z.string(), type: feeTypeSchema, value: z.number() })
);

/** soa_no and created_by are set by the database, never sent from here. */
export async function createSoa(
  values: SoaFormValues
): Promise<ActionResult & { id?: string }> {
  await requireModule("soa", "create");

  const supabase = await createClient();
  const prepared = await prepareSoaValues(supabase, values, { taxes: [], fees: [] });
  if (!prepared.ok) return prepared;

  const { data, error } = await supabase
    .from("statements")
    .insert({ ...soaValuesToRow(prepared.values), kind: "generated" })
    .select("id")
    .single();

  if (error || !data) {
    logError("createSoa failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidateSoa();
  return { ok: true, id: data.id };
}

export async function updateSoa(
  id: string,
  values: SoaFormValues
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const supabase = await createClient();
  const { data: current, error: currentError } = await supabase
    .from("statements")
    .select("taxes, fees")
    .eq("id", id)
    .eq("kind", "generated")
    .is("deleted_at", null)
    .maybeSingle();
  if (currentError) {
    logError("updateSoa read failed", currentError);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!current) return { ok: false, error: GONE_MESSAGE };
  const savedTaxes = savedTaxesSchema.safeParse(current.taxes);
  const savedFees = savedFeesSchema.safeParse(current.fees);

  const prepared = await prepareSoaValues(supabase, values, {
    taxes: savedTaxes.success ? savedTaxes.data : [],
    fees: savedFees.success ? savedFees.data : [],
  });
  if (!prepared.ok) return prepared;

  const { data, error } = await supabase
    .from("statements")
    .update({ ...soaValuesToRow(prepared.values), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("kind", "generated")
    .is("deleted_at", null)
    .select("id");

  const duplicate = duplicateBookingMessage(error);
  if (duplicate) return { ok: false, error: duplicate };
  if (error) {
    logError("updateSoa failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidateSoa(id);
  return { ok: true };
}

/** Records an SOA issued before this system, with an optional file. */
export async function createPreviousSoa(
  values: PreviousSoaFormValues,
  file: SoaFileChange
): Promise<ActionResult & { id?: string }> {
  await requireModule("soa", "create");

  const parsed = previousSoaFormSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  let filePatch = NO_FILE;
  if (file?.action === "replace") {
    const verified = await verifyUploadedFile(file);
    if (!verified.ok) return verified;
    filePatch = verified.patch;
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .insert({ ...previousSoaValuesToRow(parsed.data), ...filePatch, kind: "previous" })
    .select("id")
    .single();

  if (error || !data) {
    logError("createPreviousSoa failed", error);
    if (filePatch.file_storage_key) await removeStored(filePatch.file_storage_key);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidateSoa();
  return { ok: true, id: data.id };
}

export async function updatePreviousSoa(
  id: string,
  values: PreviousSoaFormValues,
  file: SoaFileChange
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const parsed = previousSoaFormSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data: current, error: currentError } = await supabase
    .from("statements")
    .select("file_storage_key")
    .eq("id", id)
    .eq("kind", "previous")
    .is("deleted_at", null)
    .maybeSingle();
  if (currentError) {
    logError("updatePreviousSoa read failed", currentError);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!current) return { ok: false, error: GONE_MESSAGE };

  let filePatch: FilePatch | null = null;
  if (file?.action === "replace") {
    const verified = await verifyUploadedFile(file);
    if (!verified.ok) return verified;
    filePatch = verified.patch;
  } else if (file?.action === "remove") {
    filePatch = NO_FILE;
  }

  const { error } = await supabase
    .from("statements")
    .update({
      ...previousSoaValuesToRow(parsed.data),
      ...(filePatch ?? {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .is("deleted_at", null);

  const duplicate = duplicateBookingMessage(error);
  if (duplicate) {
    if (filePatch?.file_storage_key) await removeStored(filePatch.file_storage_key);
    return { ok: false, error: duplicate };
  }
  if (error) {
    logError("updatePreviousSoa failed", error);
    if (filePatch?.file_storage_key) await removeStored(filePatch.file_storage_key);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  // The row no longer points at the old file, so it can go.
  if (filePatch && current.file_storage_key) {
    await removeStored(current.file_storage_key);
  }

  revalidateSoa(id);
  return { ok: true };
}

/**
 * Soft delete: the SOA is kept (with its number, file and history) and
 * hidden from the lists and sales reports. It can be restored. An SOA
 * with active receipts can't be deleted (database rule).
 */
export async function deleteSoa(id: string): Promise<ActionResult> {
  await requireModule("soa", "delete");

  if (!idSchema.safeParse(id).success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");

  if (error?.hint === "statement_has_receipts") {
    return {
      ok: false,
      error:
        "This statement has acknowledgement receipts. Move them to another statement or delete them first.",
    };
  }
  if (error) {
    logError("deleteSoa failed", error);
    return {
      ok: false,
      error: "Something went wrong deleting that statement. Please try again.",
    };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: "That statement was already deleted. Refresh the page." };
  }

  revalidateSoa(id);
  revalidatePath("/admin/dashboard");
  return { ok: true };
}

/** Undoes a soft delete. */
export async function restoreSoa(id: string): Promise<ActionResult> {
  await requireModule("soa", "delete");

  if (!idSchema.safeParse(id).success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .update({ deleted_at: null })
    .eq("id", id)
    .not("deleted_at", "is", null)
    .select("id");

  const duplicate = duplicateBookingMessage(error);
  if (duplicate) return { ok: false, error: duplicate };
  if (error) {
    logError("restoreSoa failed", error);
    return { ok: false, error: "Something went wrong restoring that statement. Please try again." };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: "That statement isn't deleted. Refresh the page." };
  }

  revalidateSoa(id);
  revalidatePath("/admin/dashboard");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// CRM links
// ---------------------------------------------------------------------------

/**
 * Links an SOA to a contact from the contact's page. Only an unlinked SOA
 * is changed, so a stale "Link existing" list can't take an SOA away from
 * another contact.
 */
export async function linkSoaToContact(
  soaId: string,
  contactId: string
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .update({ contact_id: contactId })
    .eq("id", soaId)
    .is("deleted_at", null)
    .is("contact_id", null)
    .select("id");

  const duplicate = duplicateBookingMessage(error);
  if (duplicate) return { ok: false, error: duplicate };
  if (error) {
    logError("linkSoaToContact failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: "That statement is already linked to a contact. Refresh and try again.",
    };
  }

  revalidateSoa(soaId);
  return { ok: true };
}

/** Removes an SOA's link to this contact. The SOA itself is untouched. */
export async function unlinkSoaFromContact(
  soaId: string,
  contactId: string
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const supabase = await createClient();
  const { error } = await supabase
    .from("statements")
    .update({ contact_id: null })
    .eq("id", soaId)
    .is("deleted_at", null)
    .eq("contact_id", contactId);

  if (error) {
    logError("unlinkSoaFromContact failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidateSoa(soaId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

async function logSend(
  supabase: Supabase,
  entry: {
    statementId: string;
    sentTo: string;
    subject: string;
    status: "sent" | "failed";
    providerMessageId: string | null;
    sentByName: string | null;
  }
) {
  const { error } = await supabase.from("statement_emails").insert({
    statement_id: entry.statementId,
    sent_to: entry.sentTo,
    subject: entry.subject,
    status: entry.status,
    provider_message_id: entry.providerMessageId,
    sent_by_name: entry.sentByName,
  });
  if (error) logError("statement_emails insert failed", error);
}

/**
 * Emails the SOA as an attachment: the generated PDF, or a previous SOA's
 * own file (a PDF built from its amounts when it has none). Awaited inline
 * so a failure shows as an error, never a false success. Every attempt is
 * logged.
 */
export async function sendSoaEmail(
  soaId: string,
  values: SoaEmailValues
): Promise<ActionResult> {
  const profile = await requireModule("soa", "update");

  const parsed = soaEmailSchema.safeParse(values);
  if (!idSchema.safeParse(soaId).success || !parsed.success) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const soa = await fetchSoaForPdf(supabase, soaId);
  if (!soa || soa.deleted_at) return { ok: false, error: GONE_MESSAGE };

  let attachment: Awaited<ReturnType<typeof buildSoaAttachment>>;
  try {
    // Same logo as the public site header.
    const logoSrc = new URL("/logo.png", await getSiteOrigin()).toString();
    attachment = await buildSoaAttachment(
      soa,
      logoSrc,
      await loadActivePaymentOptions(supabase)
    );
  } catch (err) {
    logError("sendSoaEmail attachment failed", err, { soaNo: soa.soa_no });
    return { ok: false, error: "Couldn't prepare the SOA file. Please try again." };
  }

  const { to, subject, message } = parsed.data;
  let providerMessageId: string | null = null;
  let sendError: string | null = null;
  try {
    const result = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      react: createElement(SoaEmail, { name: soa.bill_to_name, message }),
      attachments: [attachment],
    });
    providerMessageId = result.data?.id ?? null;
    sendError = result.error?.message ?? null;
  } catch (err) {
    sendError = err instanceof Error ? err.message : String(err);
  }

  if (sendError) logError("sendSoaEmail failed", sendError, { soaNo: soa.soa_no });

  await logSend(supabase, {
    statementId: soa.id,
    sentTo: to,
    subject,
    status: sendError ? "failed" : "sent",
    providerMessageId,
    sentByName: profile.name,
  });

  revalidatePath(`/admin/soa/${soa.id}`);
  return sendError ? { ok: false, error: SEND_ERROR_MESSAGE } : { ok: true };
}

// ---------------------------------------------------------------------------
// Status (only confirmed SOAs count as sales)
// ---------------------------------------------------------------------------

const cancelReasonSchema = z.string().trim().max(500).optional();

/**
 * Confirm, cancel, or put an SOA back to Issued. When and by whom are
 * recorded by the database (statements_track_status trigger).
 */
export async function setSoaStatus(
  id: string,
  status: SoaStatus,
  reason?: string
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const parsedReason = cancelReasonSchema.safeParse(reason);
  if (
    !idSchema.safeParse(id).success ||
    !(SOA_STATUSES as readonly string[]).includes(status) ||
    !parsedReason.success
  ) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .update({
      status,
      cancel_reason: status === "cancelled" ? parsedReason.data || null : null,
    })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");

  const duplicate = duplicateBookingMessage(error);
  if (duplicate) return { ok: false, error: duplicate };
  if (error) {
    logError("setSoaStatus failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidateSoa(id);
  revalidatePath("/admin/dashboard");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Costs (Costs & Profit permission; RLS hides them from everyone else)
// ---------------------------------------------------------------------------

/** Saves the SOA's supplier costs. No lines = no costs entered. */
export async function saveSoaCosts(
  statementId: string,
  values: CostsFormValues
): Promise<ActionResult> {
  const profile = await requireModule("costs", "update");

  const parsed = costsFormSchema.safeParse(values);
  if (!idSchema.safeParse(statementId).success || !parsed.success) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const { data: live, error: liveError } = await supabase
    .from("statements")
    .select("id")
    .eq("id", statementId)
    .is("deleted_at", null)
    .maybeSingle();
  if (liveError) {
    logError("saveSoaCosts read failed", liveError);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!live) return { ok: false, error: GONE_MESSAGE };

  const { error } =
    parsed.data.lines.length === 0
      ? await supabase.from("statement_costs").delete().eq("statement_id", statementId)
      : await supabase.from("statement_costs").upsert({
          statement_id: statementId,
          lines: costLinesToRow(parsed.data.lines),
          total_cost: costTotal(parsed.data.lines),
          updated_at: new Date().toISOString(),
          updated_by: profile.id,
        });

  if (error) {
    logError("saveSoaCosts failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath(`/admin/soa/${statementId}`);
  revalidatePath("/admin/dashboard");
  return { ok: true };
}
