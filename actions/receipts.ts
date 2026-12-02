"use server";

import { revalidatePath } from "next/cache";
import { createElement } from "react";
import { z } from "zod";

import { requireModule } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  receiptFormSchema,
  type ReceiptFormValues,
} from "@/components/admin/receipts/receipt-form-schema";
import { receiptValuesToRow } from "@/lib/receipts/receipt-row";
import { SoaEmail } from "@/components/email/soa-email";
import { FROM_EMAIL, resend } from "@/lib/resend";
import { fetchReceiptForPdf, renderReceiptPdf } from "@/lib/pdf/soa-pdf";
import { receiptEmailSchema, type ReceiptEmailValues } from "@/lib/soa/email-schema";
import { getSiteOrigin } from "@/actions/auth";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";
const INVALID_MESSAGE =
  "Some fields are invalid. Please review the form and try again.";
const GONE_MESSAGE = "That receipt no longer exists or was deleted.";
const NO_SOA_MESSAGE = "That statement no longer exists or was deleted. Pick another one.";

const idSchema = z.uuid();

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * An AR changes its SOA's paid amount and balance (worked out by the
 * database), so the SOA pages, lists and contact pages refresh too.
 */
function revalidateReceipts(id?: string, statementIds: Array<string | null | undefined> = []) {
  revalidatePath("/admin/receipts");
  if (id) revalidatePath(`/admin/receipts/${id}`);
  revalidatePath("/admin/soa");
  for (const statementId of new Set(statementIds)) {
    if (statementId) revalidatePath(`/admin/soa/${statementId}`);
  }
  revalidatePath("/admin/crm/[id]", "page");
  revalidatePath("/admin/dashboard");
}

/** Maps the database's own refusals to something staff can act on. */
function saveError(error: { code?: string; hint?: string } | null, where: string): string {
  if (error?.hint === "receipt_year_locked") {
    return "The receipt number is for its year, so the date has to stay in that year. Delete it and make a new receipt instead.";
  }
  if (error?.hint === "statement_deleted" || error?.code === "23503") return NO_SOA_MESSAGE;
  if (error?.hint === "receipt_deleted") return GONE_MESSAGE;
  logError(where, error);
  return GENERIC_ERROR_MESSAGE;
}

async function statementExists(supabase: Supabase, id: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from("statements")
    .select("id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) {
    logError("receipt statement check failed", error);
    return null;
  }
  return Boolean(data);
}

// ---------------------------------------------------------------------------
// Create / update / delete
// ---------------------------------------------------------------------------

/** receipt_no and created_by are set by the database. */
export async function createReceipt(
  values: ReceiptFormValues
): Promise<ActionResult & { id?: string; receiptNo?: string }> {
  await requireModule("soa", "create");

  const parsed = receiptFormSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const exists = await statementExists(supabase, parsed.data.statementId);
  if (exists === null) return { ok: false, error: GENERIC_ERROR_MESSAGE };
  if (!exists) return { ok: false, error: NO_SOA_MESSAGE };

  const { data, error } = await supabase
    .from("receipts")
    .insert(receiptValuesToRow(parsed.data))
    .select("id, receipt_no")
    .single();

  if (error || !data) return { ok: false, error: saveError(error, "createReceipt failed") };

  revalidateReceipts(undefined, [parsed.data.statementId]);
  return { ok: true, id: data.id, receiptNo: data.receipt_no };
}

export async function updateReceipt(
  id: string,
  values: ReceiptFormValues
): Promise<ActionResult> {
  await requireModule("soa", "update");

  const parsed = receiptFormSchema.safeParse(values);
  if (!idSchema.safeParse(id).success || !parsed.success) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const { data: current, error: currentError } = await supabase
    .from("receipts")
    .select("statement_id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (currentError) {
    logError("updateReceipt read failed", currentError);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  if (!current) return { ok: false, error: GONE_MESSAGE };

  const { data, error } = await supabase
    .from("receipts")
    .update({ ...receiptValuesToRow(parsed.data), updated_at: new Date().toISOString() })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id");

  if (error) return { ok: false, error: saveError(error, "updateReceipt failed") };
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidateReceipts(id, [current.statement_id, parsed.data.statementId]);
  return { ok: true };
}

/**
 * Soft delete: the AR is kept (with its number) and hidden; it no longer
 * counts as paid on its SOA. It can be restored. Its number is never
 * reused.
 */
export async function deleteReceipt(id: string): Promise<ActionResult> {
  await requireModule("soa", "delete");

  if (!idSchema.safeParse(id).success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("receipts")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .is("deleted_at", null)
    .select("statement_id");

  if (error) {
    logError("deleteReceipt failed", error);
    return { ok: false, error: "Something went wrong deleting that receipt. Please try again." };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidateReceipts(id, [data[0].statement_id]);
  return { ok: true };
}

/** Undoes a soft delete. Its SOA must not be deleted (database rule). */
export async function restoreReceipt(id: string): Promise<ActionResult> {
  await requireModule("soa", "delete");

  if (!idSchema.safeParse(id).success) return { ok: false, error: INVALID_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("receipts")
    .update({ deleted_at: null })
    .eq("id", id)
    .not("deleted_at", "is", null)
    .select("statement_id");

  if (error?.hint === "statement_deleted") {
    return {
      ok: false,
      error: "Its statement is deleted. Restore the statement first.",
    };
  }
  if (error) {
    logError("restoreReceipt failed", error);
    return { ok: false, error: "Something went wrong restoring that receipt. Please try again." };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: "That receipt isn't deleted. Refresh the page." };
  }

  revalidateReceipts(id, [data[0].statement_id]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Linking (every AR belongs to exactly one SOA)
// ---------------------------------------------------------------------------

/**
 * Links an AR to an SOA from the SOA maker. An AR always has an SOA, so
 * this moves it off the SOA it was on; only that SOA is changed, so a
 * stale list can't move an AR that was moved meanwhile.
 */
export async function linkReceiptToSoa(
  receiptId: string,
  statementId: string,
  fromStatementId: string
): Promise<ActionResult> {
  await requireModule("soa", "update");

  if (
    !idSchema.safeParse(receiptId).success ||
    !idSchema.safeParse(statementId).success ||
    !idSchema.safeParse(fromStatementId).success ||
    statementId === fromStatementId
  ) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("receipts")
    .update({ statement_id: statementId, updated_at: new Date().toISOString() })
    .eq("id", receiptId)
    .eq("statement_id", fromStatementId)
    .is("deleted_at", null)
    .select("id");

  if (error) return { ok: false, error: saveError(error, "linkReceiptToSoa failed") };
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: "That receipt was changed or moved meanwhile. Refresh and try again.",
    };
  }

  revalidateReceipts(receiptId, [statementId, fromStatementId]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

/**
 * Emails the AR as a PDF. It shows only this payment -- not the SOA total
 * or balance. The send is logged on the AR's SOA (statement_emails), so
 * it also counts as contact with the customer.
 */
export async function sendReceiptEmail(
  receiptId: string,
  values: ReceiptEmailValues
): Promise<ActionResult & { receiptNo?: string }> {
  const profile = await requireModule("soa", "update");

  const parsed = receiptEmailSchema.safeParse(values);
  if (!idSchema.safeParse(receiptId).success || !parsed.success) {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const receipt = await fetchReceiptForPdf(supabase, receiptId);
  if (!receipt || receipt.deleted) return { ok: false, error: GONE_MESSAGE };

  let content: Buffer;
  try {
    const logoSrc = new URL("/logo.png", await getSiteOrigin()).toString();
    content = await renderReceiptPdf(receipt, logoSrc);
  } catch (err) {
    logError("sendReceiptEmail PDF failed", err, { receiptNo: receipt.receiptNo });
    return { ok: false, error: "Couldn't prepare the receipt. Please try again." };
  }

  const subject = `Acknowledgement Receipt ${receipt.receiptNo} – TravelSentro`;
  const { to, message } = parsed.data;
  let providerMessageId: string | null = null;
  let sendError: string | null = null;
  try {
    const result = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      react: createElement(SoaEmail, { name: receipt.billToName, message }),
      attachments: [
        { filename: `AR-${receipt.receiptNo}.pdf`, content, contentType: "application/pdf" },
      ],
    });
    providerMessageId = result.data?.id ?? null;
    sendError = result.error?.message ?? null;
  } catch (err) {
    sendError = err instanceof Error ? err.message : String(err);
  }

  if (sendError) logError("sendReceiptEmail failed", sendError, { receiptNo: receipt.receiptNo });

  const { error: logErr } = await supabase.from("statement_emails").insert({
    statement_id: receipt.statementId,
    sent_to: to,
    subject,
    status: sendError ? "failed" : "sent",
    provider_message_id: providerMessageId,
    sent_by_name: profile.name,
    kind: "receipt",
    receipt_id: receipt.receiptId,
  });
  if (logErr) logError("statement_emails insert failed", logErr);

  revalidatePath(`/admin/receipts/${receipt.receiptId}`);
  revalidatePath(`/admin/soa/${receipt.statementId}`);
  return sendError
    ? { ok: false, error: "Couldn't send the email. Please try again." }
    : { ok: true, receiptNo: receipt.receiptNo };
}
