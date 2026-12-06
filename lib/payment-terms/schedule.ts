import type { PaymentRule } from "./schema";

export type BuiltInstallment = { dueDate: string; label: string; amount: number };

export type BuildScheduleResult =
  | { ok: true; installments: BuiltInstallment[] }
  | { ok: false; error: string };

/** YYYY-MM-DD plus (or minus) whole days, in calendar days. */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const isIsoDate = (value: string | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

const peso = (cents: number) =>
  `₱${(cents / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Turns a payment term's plan into an SOA payment schedule.
 *
 * - Amounts are worked out in whole centavos. The last payment is the
 *   remaining balance, so the schedule always adds up to the total exactly
 *   (any leftover centavo from a % split lands there).
 * - A balance of 0 (earlier payments already cover the total) is left out.
 * - A due date that has already passed (e.g. 30 days before a departure
 *   that's 10 days away) becomes `today`.
 */
export function buildScheduleFromRules(input: {
  rules: PaymentRule[];
  total: number;
  pax?: number;
  issueDate: string;
  travelStart?: string;
  /** YYYY-MM-DD in Manila. */
  today: string;
}): BuildScheduleResult {
  const { rules } = input;
  if (rules.length === 0) {
    return { ok: false, error: "These payment terms have no payment plan." };
  }

  const totalCents = Math.round(input.total * 100);
  if (!(totalCents > 0)) {
    return { ok: false, error: "Add prices first. The total is ₱0." };
  }

  const pax = typeof input.pax === "number" && Number.isFinite(input.pax) ? input.pax : 0;
  if (rules.some((rule) => rule.amountType === "per_pax") && pax <= 0) {
    return { ok: false, error: "Enter the number of pax under Booking details first." };
  }
  if (
    rules.some((rule) => rule.dueType === "days_before_departure") &&
    !isIsoDate(input.travelStart)
  ) {
    return { ok: false, error: "Enter the departure date under Booking details first." };
  }
  if (!isIsoDate(input.issueDate)) {
    return { ok: false, error: "Pick the SOA date first." };
  }

  let remaining = totalCents;
  const installments: BuiltInstallment[] = [];
  for (const rule of rules) {
    const amount = rule.amount ?? 0;
    const cents =
      rule.amountType === "balance"
        ? remaining
        : rule.amountType === "percent"
          ? Math.round((totalCents * amount) / 100)
          : rule.amountType === "per_pax"
            ? Math.round(amount * 100) * pax
            : Math.round(amount * 100);
    if (cents > remaining) {
      return {
        ok: false,
        error: `These payment terms ask for more than the total of ${peso(totalCents)}. Change the schedule by hand.`,
      };
    }
    remaining -= cents;

    const days = rule.days ?? 0;
    const due =
      rule.dueType === "days_after_soa"
        ? addDays(input.issueDate, days)
        : rule.dueType === "days_before_departure"
          ? addDays(input.travelStart as string, -days)
          : input.issueDate;

    if (cents > 0) {
      installments.push({
        dueDate: due < input.today ? input.today : due,
        label: rule.label?.trim() ?? "",
        amount: cents / 100,
      });
    }
  }
  return { ok: true, installments };
}
