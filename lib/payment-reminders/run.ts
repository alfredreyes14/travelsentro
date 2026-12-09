import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { todayInManila } from "@/components/admin/soa/soa-form-schema";
import { SITE_URL } from "@/lib/constants";
import { remainingEmailQuota } from "@/lib/crm/email-quota";
import { loadActivePaymentOptions } from "@/lib/payment-options/load";
import { addDays } from "@/lib/payment-terms/schedule";
import { fetchSoaForPdf } from "@/lib/pdf/soa-pdf";
import { createServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";
import { logError, logInfo } from "@/lib/log";

import {
  amountDueNow,
  REMINDER_WINDOWS,
  reminderEmailText,
  reminderStepFor,
  type AutoReminderStep,
} from "./schedule";
import { parseInstallments, reminderRecipients, sendPaymentReminderEmail } from "./send";
import { formatSoaNo } from "@/lib/soa/soa-number";

/**
 * The daily payment reminder run, called from the daily cron
 * (app/api/cron/follow-ups) before lead follow-ups, so reminders get first
 * use of the email quota.
 *
 * Who gets one: Confirmed SOAs (the same ones the sales dashboard lists as
 * due/overdue) that aren't deleted, still have a balance, have a next due
 * date, and aren't paused. Each step (before / due / after, see
 * REMINDER_WINDOWS) goes out at most once per due date. An SOA emailed in
 * the last 20 hours (by staff or a reminder) is skipped for the day. When
 * a payment is recorded, the next due date moves on and reminders follow.
 *
 * Off by default: PAYMENT_REMINDERS_ENABLED=true turns it on. Vercel only
 * runs crons on production.
 */

export const AUTOMATED_REMINDER_NAME = "Automated reminder";

const DEFAULT_DAILY_LIMIT = 20;
// Left free for website auto-replies, staff alerts and staff's own sends.
const QUOTA_RESERVE = 30;
// Stop starting new sends after this, so the follow-ups in the same cron
// call still have time to run.
const TIME_BUDGET_MS = 60_000;
const RECENT_EMAIL_HOURS = 20;

export type PaymentReminderRunResult = {
  /** SOAs with a reminder due today and not yet sent. */
  due: number;
  sent: number;
  failed: number;
  /** Due, but no email address on the SOA's history or its contact. */
  noEmail: number;
  /** Due, but left for tomorrow (daily limit or time budget). */
  deferred: number;
  limit: number;
  skippedReason?: "disabled" | "quota";
};

export function isPaymentReminderAutomationEnabled(): boolean {
  return process.env.PAYMENT_REMINDERS_ENABLED === "true";
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || SITE_URL).replace(/\/+$/, "");
}

const EMPTY: Omit<PaymentReminderRunResult, "skippedReason"> = {
  due: 0,
  sent: 0,
  failed: 0,
  noEmail: 0,
  deferred: 0,
  limit: 0,
};

type Candidate = {
  id: string;
  soa_no: string;
  contact_id: string | null;
  next_due_date: string;
  balance: number;
  amount_paid: number;
  installments: unknown;
  step: AutoReminderStep;
};

/** Candidates whose step was already sent, or that were emailed recently. */
async function alreadyHandled(
  supabase: SupabaseClient,
  candidates: Candidate[]
): Promise<Set<string>> {
  const handled = new Set<string>();
  if (candidates.length === 0) return handled;

  const since = new Date(Date.now() - RECENT_EMAIL_HOURS * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from("statement_emails")
    .select("statement_id, kind, reminder_due_date, reminder_step, created_at")
    .in(
      "statement_id",
      candidates.map((c) => c.id)
    )
    .eq("status", "sent")
    .or(`kind.eq.reminder,created_at.gt."${since}"`);
  if (error) throw new Error(`statement_emails read failed: ${error.message}`);

  const byId = new Map(candidates.map((c) => [c.id, c]));
  for (const row of (data ?? []) as Array<{
    statement_id: string;
    kind: string;
    reminder_due_date: string | null;
    reminder_step: string | null;
    created_at: string;
  }>) {
    const candidate = byId.get(row.statement_id);
    if (!candidate) continue;
    const sameStep =
      row.kind === "reminder" &&
      row.reminder_due_date === candidate.next_due_date &&
      row.reminder_step === candidate.step;
    if (sameStep || row.created_at > since) handled.add(row.statement_id);
  }
  return handled;
}

export async function runPaymentReminders(): Promise<PaymentReminderRunResult> {
  if (!isPaymentReminderAutomationEnabled()) {
    return { ...EMPTY, skippedReason: "disabled" };
  }

  const startedAt = Date.now();
  const supabase = createServiceClient();

  const quotaLeft = (await remainingEmailQuota(supabase)) - QUOTA_RESERVE;
  const limit = Math.min(envNumber("PAYMENT_REMINDER_DAILY_LIMIT", DEFAULT_DAILY_LIMIT), quotaLeft);
  if (limit <= 0) {
    const result = { ...EMPTY, skippedReason: "quota" as const };
    logInfo("Payment reminders", result);
    return result;
  }

  const today = todayInManila();
  const { data: rows, error } = await supabase
    .from("statements")
    .select("id, soa_no, contact_id, next_due_date, balance, amount_paid, installments")
    .is("deleted_at", null)
    .eq("status", "confirmed")
    .eq("reminders_paused", false)
    .gt("balance", 0)
    .gte("next_due_date", addDays(today, -REMINDER_WINDOWS.after[1]))
    .lte("next_due_date", addDays(today, -REMINDER_WINDOWS.before[0]))
    // Most overdue first, so they win when the daily limit is reached.
    .order("next_due_date", { ascending: true });
  if (error) throw new Error(`statements read failed: ${error.message}`);

  const candidates: Candidate[] = [];
  for (const row of rows ?? []) {
    const step = reminderStepFor(row.next_due_date, today);
    if (step) {
      candidates.push({
        ...row,
        balance: Number(row.balance),
        amount_paid: Number(row.amount_paid),
        step,
      });
    }
  }

  const handled = await alreadyHandled(supabase, candidates);
  const due = candidates.filter((c) => !handled.has(c.id));
  const recipients = await reminderRecipients(supabase, due);
  const sendable = due.filter((c) => recipients.has(c.id));

  const result: PaymentReminderRunResult = {
    ...EMPTY,
    due: due.length,
    noEmail: due.length - sendable.length,
    limit,
  };
  if (sendable.length === 0) {
    logInfo("Payment reminders", result);
    return result;
  }

  const logoSrc = `${siteOrigin()}/logo.png`;
  const paymentOptions = await loadActivePaymentOptions(
    supabase as unknown as SupabaseClient<Database>
  );

  for (const [index, candidate] of sendable.entries()) {
    if (index >= limit || Date.now() - startedAt > TIME_BUDGET_MS) {
      result.deferred = sendable.length - index;
      break;
    }

    const soa = await fetchSoaForPdf(
      supabase as unknown as SupabaseClient<Database>,
      candidate.id
    );
    if (!soa) {
      result.failed++;
      continue;
    }

    const amountDue = amountDueNow({
      installments: parseInstallments(candidate.installments),
      totalPaid: candidate.amount_paid,
      balance: candidate.balance,
      nextDueDate: candidate.next_due_date,
      today,
    });
    const { subject, message } = reminderEmailText({
      soaNo: soa.original_no ?? formatSoaNo(soa.soa_no),
      dueDate: candidate.next_due_date,
      today,
      amountDue,
      balance: candidate.balance,
    });

    try {
      const sent = await sendPaymentReminderEmail({
        supabase,
        soa,
        to: recipients.get(candidate.id)!,
        subject,
        message,
        step: candidate.step,
        dueDate: candidate.next_due_date,
        senderName: AUTOMATED_REMINDER_NAME,
        logoSrc,
        paymentOptions,
      });
      if (sent.ok) result.sent++;
      else result.failed++;
    } catch (err) {
      logError("Payment reminder failed", err, { soaNo: candidate.soa_no });
      result.failed++;
    }
  }

  logInfo("Payment reminders", result);
  return result;
}
