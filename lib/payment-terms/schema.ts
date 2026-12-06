import { z } from "zod";

/**
 * Payment terms (Settings > Variables > Payment Terms): the wording printed
 * on an SOA, plus an optional payment plan that fills in the SOA's payment
 * schedule. See supabase/migrations/20261211120000_payment_terms.sql.
 */

/**
 * How much a payment is:
 * - percent: a percent of the SOA total
 * - fixed:   a peso amount
 * - per_pax: a peso amount x the SOA's pax
 * - balance: whatever is left. Always the last payment, and only the last,
 *            so the schedule always adds up to the total exactly.
 */
export const PAYMENT_AMOUNT_TYPES = ["percent", "fixed", "per_pax", "balance"] as const;
export type PaymentAmountType = (typeof PAYMENT_AMOUNT_TYPES)[number];

export const PAYMENT_AMOUNT_TYPE_LABELS: Record<PaymentAmountType, string> = {
  percent: "% of total",
  fixed: "Fixed amount",
  per_pax: "Amount per pax",
  balance: "Remaining balance",
};

/** When a payment is due. */
export const PAYMENT_DUE_TYPES = ["soa_date", "days_after_soa", "days_before_departure"] as const;
export type PaymentDueType = (typeof PAYMENT_DUE_TYPES)[number];

export const PAYMENT_DUE_TYPE_LABELS: Record<PaymentDueType, string> = {
  soa_date: "On the SOA date",
  days_after_soa: "Days after the SOA date",
  days_before_departure: "Days before departure",
};

export const MAX_PAYMENT_RULES = 12;

function hasAtMostDecimals(value: number, places: number): boolean {
  const factor = 10 ** places;
  return Math.abs(Math.round(value * factor) - value * factor) < 1e-6;
}

/** One payment in a term's plan. */
export const paymentRuleSchema = z
  .object({
    label: z.string().trim().max(60, "Keep it under 60 characters").optional(),
    amountType: z.enum(PAYMENT_AMOUNT_TYPES),
    // Not used by "balance".
    amount: z.number({ error: "Please enter an amount" }).optional(),
    dueType: z.enum(PAYMENT_DUE_TYPES),
    // Not used by "soa_date".
    days: z
      .number({ error: "Please enter the number of days" })
      .int("Use a whole number")
      .min(0, "Can't be negative")
      .max(730, "That's too many days")
      .optional(),
  })
  .superRefine((rule, ctx) => {
    if (rule.amountType !== "balance") {
      if (rule.amount === undefined || !Number.isFinite(rule.amount)) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Please enter an amount" });
      } else if (rule.amount <= 0) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Must be more than 0" });
      } else if (rule.amountType === "percent" && rule.amount >= 100) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Must be less than 100%" });
      } else if (!hasAtMostDecimals(rule.amount, 2)) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: "Use at most 2 decimal places" });
      }
    }
    if (rule.dueType !== "soa_date" && (rule.days === undefined || !Number.isFinite(rule.days))) {
      ctx.addIssue({ code: "custom", path: ["days"], message: "Please enter the number of days" });
    }
  });

export type PaymentRule = z.infer<typeof paymentRuleSchema>;

/** A plan is empty (wording only) or ends with the one "balance" payment. */
export const paymentRulesSchema = z
  .array(paymentRuleSchema)
  .max(MAX_PAYMENT_RULES, `Use at most ${MAX_PAYMENT_RULES} payments`)
  .superRefine((rules, ctx) => {
    if (rules.length === 0) return;
    rules.forEach((rule, index) => {
      const isLast = index === rules.length - 1;
      if (isLast !== (rule.amountType === "balance")) {
        ctx.addIssue({
          code: "custom",
          path: [index, "amountType"],
          message: isLast
            ? "The last payment is the remaining balance"
            : "Only the last payment can be the remaining balance",
        });
      }
    });
    const percentTotal = rules.reduce(
      (sum, rule) => sum + (rule.amountType === "percent" ? (rule.amount ?? 0) : 0),
      0
    );
    if (percentTotal >= 100) {
      ctx.addIssue({
        code: "custom",
        message: "The percentages must add up to less than 100%, so a balance is left.",
      });
    }
  });

export const paymentTermFormSchema = z.object({
  name: z.string().trim().min(1, "Please name these terms").max(60),
  termsText: z
    .string()
    .trim()
    .min(1, "Please type the terms")
    .max(2000, "Keep it under 2,000 characters"),
  rules: paymentRulesSchema,
  isActive: z.boolean(),
  isDefault: z.boolean(),
});

export type PaymentTermFormValues = z.infer<typeof paymentTermFormSchema>;

export type PaymentTermRow = PaymentTermFormValues & { id: string; updatedAt: string };

/** A term as offered on the SOA form. */
export type PaymentTermOption = {
  id: string;
  name: string;
  termsText: string;
  rules: PaymentRule[];
  isDefault: boolean;
};

/** Stored rules, read back; a malformed plan is treated as none. */
export function parseStoredRules(value: unknown): PaymentRule[] {
  const parsed = paymentRulesSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** Rules as stored: only the fields each kind uses. */
export function rulesToRow(rules: PaymentRule[]) {
  return rules.map((rule) => ({
    ...(rule.label?.trim() ? { label: rule.label.trim() } : {}),
    amountType: rule.amountType,
    ...(rule.amountType === "balance" ? {} : { amount: rule.amount }),
    dueType: rule.dueType,
    ...(rule.dueType === "soa_date" ? {} : { days: rule.days }),
  }));
}

const peso = (value: number) =>
  `₱${value.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "50% · on the SOA date", "₱5,000.00 per pax · 30 days before departure". */
export function paymentRuleSummary(rule: Partial<PaymentRule>): string {
  const amount = rule.amount ?? 0;
  const what =
    rule.amountType === "percent"
      ? `${amount}%`
      : rule.amountType === "fixed"
        ? peso(amount)
        : rule.amountType === "per_pax"
          ? `${peso(amount)} per pax`
          : "Balance";
  const days = rule.days ?? 0;
  const when =
    rule.dueType === "days_after_soa"
      ? `${plural(days, "day")} after the SOA date`
      : rule.dueType === "days_before_departure"
        ? `${plural(days, "day")} before departure`
        : "on the SOA date";
  const label = rule.label?.trim();
  return `${label ? `${label}: ` : ""}${what} · ${when}`;
}
