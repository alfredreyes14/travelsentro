import { format, parseISO } from "date-fns";

import { applyPaymentsToInstallments, formatPeso } from "@/lib/soa/totals";

/**
 * Pure rules for SOA payment reminders: which reminder is due today, how
 * much is owed, and the default email text. Shared by the daily job
 * (./run.ts), the staff "Send reminder" dialog (actions/payment-reminders.ts)
 * and scripts/verify-payment-reminders.ts. No server-only imports.
 */

export const AUTO_REMINDER_STEPS = ["before", "due", "after"] as const;
export type AutoReminderStep = (typeof AUTO_REMINDER_STEPS)[number];
export type ReminderStep = AutoReminderStep | "manual";

/**
 * Days from the due date (negative = before it) in which each automatic
 * reminder may go out. The windows catch up after a missed daily run; a
 * late run never sends an earlier step (no "due in 3 days" once it's due).
 *   before: 3 to 1 days before
 *   due:    on the day, or up to 2 days late
 *   after:  3 to 10 days late
 */
export const REMINDER_WINDOWS: Record<AutoReminderStep, readonly [number, number]> = {
  before: [-3, -1],
  due: [0, 2],
  after: [3, 10],
};

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD). */
/** YYYY-MM-DD plus (or minus) whole days, in calendar days. */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** The automatic reminder whose window today falls in, if any. */
export function reminderStepFor(dueDate: string, today: string): AutoReminderStep | null {
  const offset = daysBetween(dueDate, today);
  for (const step of AUTO_REMINDER_STEPS) {
    const [from, to] = REMINDER_WINDOWS[step];
    if (offset >= from && offset <= to) return step;
  }
  return null;
}

/**
 * How a reminder is worded: before the due date, on it, or after it.
 * Manual reminders use this too, so staff get the right default text.
 */
export function reminderTone(dueDate: string, today: string): AutoReminderStep {
  const offset = daysBetween(dueDate, today);
  return offset < 0 ? "before" : offset === 0 ? "due" : "after";
}

const toCents = (value: number) => Math.round(value * 100);

/**
 * What the customer should pay now: every scheduled payment due on or
 * before the later of the next due date and today, less what's already
 * paid (payments cover the earliest first). Without a schedule, the whole
 * balance. Never more than the balance, never below 0.
 */
export function amountDueNow(input: {
  installments: Array<{ dueDate?: string; amount?: number }>;
  totalPaid: number;
  balance: number;
  nextDueDate: string;
  today: string;
}): number {
  const balanceCents = Math.max(toCents(input.balance), 0);
  if (input.installments.length === 0) return balanceCents / 100;

  const cutoff = input.nextDueDate > input.today ? input.nextDueDate : input.today;
  const totalCents = toCents(input.balance) + toCents(input.totalPaid);
  const progress = applyPaymentsToInstallments(
    input.installments,
    input.totalPaid,
    totalCents / 100
  );
  const dueCents = input.installments.reduce(
    (sum, installment, i) =>
      installment.dueDate && installment.dueDate <= cutoff
        ? sum + toCents(progress[i].remaining)
        : sum,
    0
  );
  // A schedule that doesn't cover the SOA's due date: ask for the balance.
  return (dueCents > 0 ? Math.min(dueCents, balanceCents) : balanceCents) / 100;
}

/** "December 12, 2026". */
export const longDate = (isoDate: string) => format(parseISO(isoDate), "MMMM d, yyyy");

/** The default subject and message of a payment reminder. */
export function reminderEmailText(input: {
  soaNo: string;
  dueDate: string;
  today: string;
  amountDue: number;
  balance: number;
}): { subject: string; message: string } {
  const tone = reminderTone(input.dueDate, input.today);
  const date = longDate(input.dueDate);
  const amount = formatPeso(input.amountDue);

  const subject =
    tone === "before"
      ? `Payment reminder: ${input.soaNo} is due on ${date}`
      : tone === "due"
        ? `Payment due today: ${input.soaNo}`
        : `Overdue payment: ${input.soaNo}`;

  const opening =
    tone === "before"
      ? `This is a friendly reminder that your payment of ${amount} for Statement of Account ${input.soaNo} is due on ${date}.`
      : tone === "due"
        ? `This is a friendly reminder that your payment of ${amount} for Statement of Account ${input.soaNo} is due today, ${date}.`
        : `Our records show that your payment of ${amount} for Statement of Account ${input.soaNo} was due on ${date}. Please settle it as soon as you can.`;

  const lines = [opening];
  if (toCents(input.balance) > toCents(input.amountDue)) {
    lines.push(`Your total remaining balance is ${formatPeso(input.balance)}.`);
  }
  lines.push(
    "Your Statement of Account is attached to this email and includes our payment options.",
    "If you've already paid, please disregard this reminder. You can send us your proof of payment by replying to this email or messaging us on WhatsApp or Facebook.",
    "Thank you!"
  );

  return { subject, message: lines.join("\n\n") };
}
