"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getSiteOrigin } from "@/actions/auth";
import { todayInManila } from "@/components/admin/soa/soa-form-schema";
import type { ActionResult } from "@/lib/action-result";
import { requireModule } from "@/lib/auth/dal";
import { remainingEmailQuota } from "@/lib/crm/email-quota";
import { loadActivePaymentOptions } from "@/lib/payment-options/load";
import { amountDueNow, reminderEmailText } from "@/lib/payment-reminders/schedule";
import {
  parseInstallments,
  reminderRecipients,
  sendPaymentReminderEmail,
} from "@/lib/payment-reminders/send";
import { fetchSoaForPdf, type StatementForPdf } from "@/lib/pdf/soa-pdf";
import { soaEmailSchema, type SoaEmailValues } from "@/lib/soa/email-schema";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { formatSoaNo } from "@/lib/soa/soa-number";

/**
 * Staff-sent payment reminders (dashboard and SOA page), and the switch
 * that pauses the automatic ones (lib/payment-reminders/run.ts) for one
 * SOA. Same permission as emailing an SOA: SOA Update.
 */

const idSchema = z.uuid();

const GONE_MESSAGE = "That statement no longer exists or was deleted.";
const NOTHING_DUE_MESSAGE = "Nothing is owed on this statement, so there's nothing to remind.";
const INVALID_MESSAGE = "Some fields are invalid. Please review the form and try again.";

export type PaymentReminderDraft = {
  soaNo: string;
  billToName: string;
  dueDate: string;
  /** Empty when no address is on file. */
  to: string;
  subject: string;
  message: string;
};

/** Why an SOA can't be reminded about, or null when it can. */
function notRemindable(soa: StatementForPdf | null): string | null {
  if (!soa || soa.deleted_at) return GONE_MESSAGE;
  if (soa.status === "cancelled") return "This statement is cancelled.";
  if (!(Number(soa.balance) > 0) || !soa.next_due_date) return NOTHING_DUE_MESSAGE;
  return null;
}

function draftText(soa: StatementForPdf, today: string) {
  const balance = Number(soa.balance);
  const dueDate = soa.next_due_date as string;
  return reminderEmailText({
    soaNo: soa.original_no ?? formatSoaNo(soa.soa_no),
    dueDate,
    today,
    amountDue: amountDueNow({
      installments: parseInstallments(soa.installments),
      totalPaid: Number(soa.amount_paid),
      balance,
      nextDueDate: dueDate,
      today,
    }),
    balance,
  });
}

/** The "Send reminder" dialog's starting values. */
export async function getPaymentReminderDraft(
  soaId: string
): Promise<{ ok: true; draft: PaymentReminderDraft } | { ok: false; error: string }> {
  await requireModule("soa", "update");
  if (!idSchema.safeParse(soaId).success) return { ok: false, error: GONE_MESSAGE };

  const supabase = await createClient();
  const soa = await fetchSoaForPdf(supabase, soaId);
  const problem = notRemindable(soa);
  if (problem || !soa) return { ok: false, error: problem ?? GONE_MESSAGE };

  const recipients = await reminderRecipients(supabase, [soa]);
  return {
    ok: true,
    draft: {
      soaNo: soa.soa_no,
      billToName: soa.bill_to_name,
      dueDate: soa.next_due_date as string,
      to: recipients.get(soa.id) ?? "",
      ...draftText(soa, todayInManila()),
    },
  };
}

export async function sendPaymentReminder(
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
  const problem = notRemindable(soa);
  if (problem || !soa) return { ok: false, error: problem ?? GONE_MESSAGE };

  if ((await remainingEmailQuota(supabase)) < 1) {
    return {
      ok: false,
      error: "Today's email limit (100 per 24 hours) is used up. Try again later.",
    };
  }

  const result = await sendPaymentReminderEmail({
    supabase,
    soa,
    to: parsed.data.to,
    subject: parsed.data.subject,
    message: parsed.data.message,
    step: "manual",
    dueDate: soa.next_due_date as string,
    senderName: profile.name,
    logoSrc: new URL("/logo.png", await getSiteOrigin()).toString(),
    paymentOptions: await loadActivePaymentOptions(supabase),
  });

  revalidatePath(`/admin/soa/${soa.id}`);
  return result;
}

/** Stops (or restarts) automatic reminders for one SOA. */
export async function setPaymentRemindersPaused(
  soaId: string,
  paused: boolean
): Promise<ActionResult> {
  await requireModule("soa", "update");
  if (!idSchema.safeParse(soaId).success || typeof paused !== "boolean") {
    return { ok: false, error: INVALID_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("statements")
    .update({ reminders_paused: paused })
    .eq("id", soaId)
    .is("deleted_at", null)
    .select("id");

  if (error) {
    logError("setPaymentRemindersPaused failed", error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
  if (!data || data.length === 0) return { ok: false, error: GONE_MESSAGE };

  revalidatePath(`/admin/soa/${soaId}`);
  return { ok: true };
}
