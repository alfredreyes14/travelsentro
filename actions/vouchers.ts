"use server";

import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireModule } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  voucherBatchSchema,
  type VoucherBatchValues,
  type VoucherFormValues,
} from "@/components/admin/vouchers/voucher-form-schema";
import { SoaEmail } from "@/components/email/soa-email";
import { FROM_EMAIL, resend } from "@/lib/resend";
import { loadVoucherPdfData, renderVoucherPdf, voucherPdfFileName } from "@/lib/pdf/voucher-pdf";
import { voucherEmailSchema, voucherEmailSubject, type VoucherEmailValues } from "@/lib/vouchers/email";
import type { VoucherIssueReason } from "@/lib/vouchers/status";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";
const UNIQUE_VIOLATION = "23505";

const idSchema = z.uuid();

function toPatch(values: VoucherFormValues) {
  return {
    type: values.type,
    partner_id: values.partnerId || null,
    title: values.title,
    value_label: values.valueLabel,
    code: values.code || null,
    contact_id: values.contactId || null,
    status: values.status,
    expires_at: values.expiresAt || null,
    template_id: values.templateId || null,
  };
}

export async function createVoucher(
  values: VoucherFormValues
): Promise<ActionResult & { id?: string }> {
  await requireModule("vouchers", "create");

  const supabase = await createClient();

  const patch = toPatch(values);

  const { data: created, error } = await supabase
    .from("vouchers")
    .insert({
      ...patch,
      // A voucher created directly with status "redeemed" (e.g. backfilling
      // a paper record) should still get a redeemed_at timestamp -- there's
      // no prior row to preserve one from, unlike updateVoucher below.
      redeemed_at: values.status === "redeemed" ? new Date().toISOString() : null,
    })
    .select("id")
    .single();

  if (error || !created) {
    if (error?.code === UNIQUE_VIOLATION) {
      return {
        ok: false,
        error: "A voucher with that code already exists.",
      };
    }
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true, id: created.id };
}

/**
 * Read-modify-write (not a blind patch) so editing an already-redeemed
 * voucher's other fields never bumps its redeemed_at -- that timestamp is
 * only ever set the moment status first transitions into "redeemed".
 */
export async function updateVoucher(
  id: string,
  values: VoucherFormValues
): Promise<ActionResult> {
  await requireModule("vouchers", "update");

  const supabase = await createClient();

  const { data: current, error: fetchError } = await supabase
    .from("vouchers")
    .select("status, redeemed_at")
    .eq("id", id)
    .single();

  if (fetchError || !current) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const patch = toPatch(values);
  const redeemedAt =
    values.status === "redeemed"
      ? (current.redeemed_at ?? new Date().toISOString())
      : current.redeemed_at;

  const { error: updateError } = await supabase
    .from("vouchers")
    .update({ ...patch, redeemed_at: redeemedAt })
    .eq("id", id);

  if (updateError) {
    if (updateError.code === UNIQUE_VIOLATION) {
      return {
        ok: false,
        error: "A voucher with that code already exists.",
      };
    }
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true };
}

/**
 * A print run: `count` new, unassigned vouchers on one design, numbered in
 * order (the database numbers them as they are inserted). They share a
 * batch_id so the whole run downloads as one PDF.
 */
export async function generateVouchers(
  values: VoucherBatchValues
): Promise<ActionResult & { batchId?: string; count?: number; firstNo?: string; lastNo?: string }> {
  await requireModule("vouchers", "create");

  const parsed = voucherBatchSchema.safeParse(values);
  if (!parsed.success || !idSchema.safeParse(parsed.data.templateId).success) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  const v = parsed.data;

  const supabase = await createClient();
  const { data: template } = await supabase
    .from("voucher_templates")
    .select("is_archived")
    .eq("id", v.templateId)
    .maybeSingle();
  if (!template || template.is_archived) {
    return { ok: false, error: "That design is no longer available. Please pick another." };
  }

  const batchId = randomUUID();
  const row = {
    type: v.type,
    partner_id: v.partnerId || null,
    title: v.title,
    value_label: v.valueLabel,
    status: "available",
    expires_at: v.expiresAt || null,
    template_id: v.templateId,
    batch_id: batchId,
  };

  const { data: created, error } = await supabase
    .from("vouchers")
    .insert(Array.from({ length: v.count }, () => row))
    .select("voucher_no");

  if (error || !created?.length) {
    logError("generateVouchers failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  // Same year and digit count within one run, so text order is number order.
  created.sort((a, b) => a.voucher_no.localeCompare(b.voucher_no));

  revalidatePath("/admin/vouchers");
  return {
    ok: true,
    batchId,
    count: created.length,
    firstNo: created[0].voucher_no,
    lastNo: created[created.length - 1].voucher_no,
  };
}

/**
 * Emails one voucher as a PDF on its design. Every send is logged in
 * voucher_emails, sent or failed. The voucher's status isn't changed.
 */
export async function sendVoucherEmail(
  voucherId: string,
  values: VoucherEmailValues
): Promise<ActionResult & { voucherNo?: string }> {
  const profile = await requireModule("vouchers", "update");

  const parsed = voucherEmailSchema.safeParse(values);
  if (!idSchema.safeParse(voucherId).success || !parsed.success) {
    return { ok: false, error: "Please check the email address and message." };
  }

  const supabase = await createClient();
  const { data: voucher } = await supabase
    .from("vouchers")
    .select("voucher_no, template_id, contacts(name)")
    .eq("id", voucherId)
    .maybeSingle();
  if (!voucher) return { ok: false, error: "That voucher no longer exists." };
  if (!voucher.template_id) {
    return { ok: false, error: "Pick a design for this voucher first." };
  }

  let content: Buffer;
  let fileName: string;
  try {
    const data = await loadVoucherPdfData(supabase, [voucher]);
    if (data.vouchers.length === 0) throw new Error("Voucher design not found");
    content = await renderVoucherPdf(data);
    fileName = voucherPdfFileName(data.vouchers);
  } catch (err) {
    logError("sendVoucherEmail PDF failed", err, { voucherNo: voucher.voucher_no });
    return { ok: false, error: "Couldn't prepare the voucher. Please try again." };
  }

  const subject = voucherEmailSubject(voucher.voucher_no);
  // A to-one embed; the generated types can't tell, so it is cast.
  const contact = voucher.contacts as unknown as { name: string } | null;
  const { to, message } = parsed.data;
  let providerMessageId: string | null = null;
  let sendError: string | null = null;
  try {
    const result = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      // Same plain branded email the SOA and AR are sent with.
      react: createElement(SoaEmail, { name: contact?.name?.trim() || "there", message }),
      attachments: [{ filename: fileName, content, contentType: "application/pdf" }],
    });
    providerMessageId = result.data?.id ?? null;
    sendError = result.error?.message ?? null;
  } catch (err) {
    sendError = err instanceof Error ? err.message : String(err);
  }

  if (sendError) logError("sendVoucherEmail failed", sendError, { voucherNo: voucher.voucher_no });

  const { error: logErr } = await supabase.from("voucher_emails").insert({
    voucher_id: voucherId,
    sent_to: to,
    subject,
    status: sendError ? "failed" : "sent",
    provider_message_id: providerMessageId,
    sent_by_name: profile.name,
  });
  if (logErr) logError("voucher_emails insert failed", logErr);

  revalidatePath("/admin/vouchers");
  return sendError
    ? { ok: false, error: "Couldn't send the email. Please try again." }
    : { ok: true, voucherNo: voucher.voucher_no };
}

/**
 * Archived vouchers are hidden from the list, the SOA voucher picker and
 * print-run PDFs. They keep their status and can be restored.
 */
export async function setVoucherArchived(id: string, archived: boolean): Promise<ActionResult> {
  await requireModule("vouchers", "update");

  if (!idSchema.safeParse(id).success || typeof archived !== "boolean") {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vouchers")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .select("id");

  if (error || !data?.length) {
    if (error) logError("setVoucherArchived failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true };
}

const DELETE_ERROR_MESSAGE = "Something went wrong deleting that voucher. Please try again.";

/** Why a voucher counts as issued; empty when it hasn't been. */
export async function getVoucherIssueReasons(
  id: string
): Promise<{ ok: true; reasons: VoucherIssueReason[] } | { ok: false; error: string }> {
  await requireModule("vouchers", "delete");
  if (!idSchema.safeParse(id).success) return { ok: false, error: DELETE_ERROR_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("voucher_issue_details", { p_voucher_id: id });
  if (error) {
    logError("voucher_issue_details failed", error);
    return { ok: false, error: DELETE_ERROR_MESSAGE };
  }
  const details = data?.[0];
  if (!details) return { ok: false, error: "That voucher no longer exists." };

  const reasons: VoucherIssueReason[] = [];
  if (details.is_assigned) reasons.push("assigned");
  if (details.is_redeemed) reasons.push("redeemed");
  if (details.is_emailed) reasons.push("emailed");
  if (details.is_on_soa) reasons.push("on_soa");
  return { ok: true, reasons };
}

/**
 * Permanently deletes a voucher and its email log. An issued voucher is
 * only deleted with `confirmedIssued`, which the dialog sends after showing
 * the warning; without it the reasons come back, so a voucher issued while
 * the dialog was open still gets its warning.
 */
export async function deleteVoucher(
  id: string,
  confirmedIssued: boolean
): Promise<ActionResult & { reasons?: VoucherIssueReason[] }> {
  await requireModule("vouchers", "delete");

  const issue = await getVoucherIssueReasons(id);
  if (!issue.ok) return issue;
  if (issue.reasons.length > 0 && confirmedIssued !== true) {
    return {
      ok: false,
      error: "This voucher has been issued. Please check the warning first.",
      reasons: issue.reasons,
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.from("vouchers").delete().eq("id", id).select("id");
  if (error || !data?.length) {
    if (error) logError("deleteVoucher failed", error);
    return { ok: false, error: DELETE_ERROR_MESSAGE };
  }

  revalidatePath("/admin/vouchers");
  return { ok: true };
}
