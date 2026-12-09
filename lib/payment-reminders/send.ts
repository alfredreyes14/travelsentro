import "server-only";

import { createElement } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { SoaEmail } from "@/components/email/soa-email";
import { soaInstallmentSchema } from "@/components/admin/soa/soa-form-schema";
import type { StatementForPdf } from "@/lib/pdf/soa-pdf";
import type { PaymentOptionForPdf } from "@/lib/payment-options/schema";
import { FROM_EMAIL, resend } from "@/lib/resend";
import { buildSoaAttachment } from "@/lib/soa/attachment";
import { logError } from "@/lib/log";

import type { ReminderStep } from "./schedule";

/**
 * The one send path for payment reminders, shared by the staff action
 * (actions/payment-reminders.ts) and the daily job (./run.ts). The SOA is
 * attached, as when staff email it. Every attempt is logged in
 * statement_emails as kind 'reminder', so it shows in the SOA's Email
 * history and counts toward the daily email limit.
 */

const installmentsSchema = z.array(soaInstallmentSchema);

/** The stored schedule, or none when the jsonb doesn't parse. */
export function parseInstallments(value: unknown): Array<{ dueDate: string; amount: number }> {
  const parsed = installmentsSchema.safeParse(value ?? []);
  if (!parsed.success) {
    logError("Malformed SOA installments", parsed.error);
    return [];
  }
  return parsed.data;
}

/**
 * Who each SOA's reminder goes to: the last address the SOA (or one of its
 * receipts) was emailed to, else its CRM contact's email. Missing = nobody
 * to email. What the caller can read decides what's found (RLS).
 */
export async function reminderRecipients(
  supabase: SupabaseClient,
  statements: Array<{ id: string; contact_id: string | null }>
): Promise<Map<string, string>> {
  const recipients = new Map<string, string>();
  if (statements.length === 0) return recipients;

  const { data: sent, error: sentError } = await supabase
    .from("statement_emails")
    .select("statement_id, sent_to")
    .in(
      "statement_id",
      statements.map((s) => s.id)
    )
    .eq("status", "sent")
    .order("created_at", { ascending: false });
  if (sentError) logError("reminderRecipients: statement_emails failed", sentError);
  for (const row of (sent ?? []) as Array<{ statement_id: string; sent_to: string }>) {
    if (!recipients.has(row.statement_id)) recipients.set(row.statement_id, row.sent_to);
  }

  const contactIds = [
    ...new Set(
      statements
        .filter((s) => !recipients.has(s.id) && s.contact_id)
        .map((s) => s.contact_id as string)
    ),
  ];
  if (contactIds.length > 0) {
    const { data: contacts, error: contactsError } = await supabase
      .from("contacts")
      .select("id, email")
      .in("id", contactIds);
    if (contactsError) logError("reminderRecipients: contacts failed", contactsError);
    const emails = new Map(
      ((contacts ?? []) as Array<{ id: string; email: string | null }>)
        .filter((c) => c.email?.trim())
        .map((c) => [c.id, c.email!.trim()])
    );
    for (const s of statements) {
      const email = s.contact_id ? emails.get(s.contact_id) : undefined;
      if (!recipients.has(s.id) && email) recipients.set(s.id, email);
    }
  }

  return recipients;
}

export type ReminderSendResult = { ok: true } | { ok: false; error: string };

export async function sendPaymentReminderEmail({
  supabase,
  soa,
  to,
  subject,
  message,
  step,
  dueDate,
  senderName,
  logoSrc,
  paymentOptions,
}: {
  supabase: SupabaseClient;
  soa: StatementForPdf;
  to: string;
  subject: string;
  message: string;
  step: ReminderStep;
  dueDate: string;
  senderName: string | null;
  logoSrc: string;
  paymentOptions: PaymentOptionForPdf[];
}): Promise<ReminderSendResult> {
  let attachment: Awaited<ReturnType<typeof buildSoaAttachment>>;
  try {
    attachment = await buildSoaAttachment(soa, logoSrc, paymentOptions);
  } catch (err) {
    logError("Payment reminder attachment failed", err, { soaNo: soa.soa_no });
    return { ok: false, error: "Couldn't prepare the SOA file. Please try again." };
  }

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

  if (sendError) {
    logError("Payment reminder send failed", sendError, { soaNo: soa.soa_no, step });
  }

  const { error: logErr } = await supabase.from("statement_emails").insert({
    statement_id: soa.id,
    sent_to: to,
    subject,
    status: sendError ? "failed" : "sent",
    provider_message_id: providerMessageId,
    sent_by_name: senderName,
    kind: "reminder",
    reminder_due_date: dueDate,
    reminder_step: step,
  });
  if (logErr) logError("statement_emails insert failed", logErr, { soaNo: soa.soa_no });

  return sendError
    ? { ok: false, error: "Couldn't send the reminder. Please try again." }
    : { ok: true };
}
