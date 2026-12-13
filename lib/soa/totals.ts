import type {
  SoaDiscount,
  SoaFee,
  SoaInstallment,
  SoaLineItem,
  SoaTax,
} from "@/components/admin/soa/soa-form-schema";

/**
 * The one place SOA math happens -- the form's live summary, the list and
 * the PDF all call this, so they can never disagree. Everything is summed
 * in whole centavos to avoid floating-point drift, then converted back.
 *
 * Rules:
 * - A line's amount is quantity x unit price. Unpriced inclusions,
 *   exclusions not added to the total, and small notes count as 0.
 * - A percent discount is a percent of the subtotal (not of the running
 *   total), so the order of discounts doesn't change their amounts.
 * - Discounts never take the total below zero: once the subtotal is used
 *   up, later discounts apply as 0.
 * - Taxes (prices are tax-exclusive) are added on top of the amount after
 *   discounts, each rounded to the centavo on its own:
 *   total = subtotal - discounts + taxes + fees + service charge.
 * - Fees (from Settings > Variables > Taxes & Fees) are added after taxes
 *   and are not taxed, each rounded to the centavo on its own: fixed = its
 *   amount; per pax = amount x pax (no pax counts as 0); percent = a
 *   percent of the amount after discounts.
 * - The service charge is a fixed amount added last; it is not taxed and
 *   not reduced by discounts.
 * - Balance = total - payments; it is negative when the customer overpaid.
 *   Payments are the SOA's Acknowledgement Receipts.
 */
export type SoaTotals = {
  lineAmounts: number[];
  subtotal: number;
  discountAmounts: number[];
  totalDiscount: number;
  /** Subtotal less discounts: what taxes are worked out on. */
  taxableAmount: number;
  taxAmounts: number[];
  totalTax: number;
  feeAmounts: number[];
  totalFee: number;
  serviceCharge: number;
  total: number;
  totalPaid: number;
  balance: number;
};

/**
 * A line that counts toward the total: an item (not a small note) with its
 * price switched on -- a priced inclusion, or an exclusion added to the
 * total. Rows saved before sections existed have neither field and are
 * priced items.
 */
export function isPricedLine(item: { kind?: string; priced?: boolean }): boolean {
  return (!item.kind || item.kind === "item") && item.priced !== false;
}

const toCents = (value: number) => Math.round(value * 100);
const fromCents = (cents: number) => cents / 100;

/** Treats missing/NaN numbers (a half-typed form) as 0. */
const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export function computeSoaTotals(input: {
  lineItems: Array<Partial<SoaLineItem>>;
  discounts: Array<Partial<SoaDiscount>>;
  /** The SOA's Acknowledgement Receipts; omitted = nothing paid yet. */
  payments?: Array<{ amount?: number }>;
  taxes?: Array<Partial<SoaTax>>;
  fees?: Array<Partial<SoaFee>>;
  pax?: number;
  serviceCharge?: number;
}): SoaTotals {
  const lineCents = input.lineItems.map((item) =>
    isPricedLine(item) ? Math.round(num(item.quantity) * num(item.unitPrice) * 100) : 0
  );
  const subtotalCents = lineCents.reduce((sum, c) => sum + c, 0);

  let remaining = Math.max(subtotalCents, 0);
  const discountCents = input.discounts.map((discount) => {
    const value = num(discount.value);
    const wanted =
      discount.type === "percent"
        ? Math.round((subtotalCents * value) / 100)
        : toCents(value);
    const applied = Math.min(Math.max(wanted, 0), remaining);
    remaining -= applied;
    return applied;
  });
  const totalDiscountCents = discountCents.reduce((sum, c) => sum + c, 0);
  const taxableCents = subtotalCents - totalDiscountCents;
  const taxCents = (input.taxes ?? []).map((tax) =>
    Math.max(Math.round((taxableCents * num(tax.rate)) / 100), 0)
  );
  const totalTaxCents = taxCents.reduce((sum, c) => sum + c, 0);
  const pax = Math.max(num(input.pax), 0);
  const feeCents = (input.fees ?? []).map((fee) => {
    const value = num(fee.value);
    const cents =
      fee.type === "percent"
        ? Math.round((taxableCents * value) / 100)
        : fee.type === "per_pax"
          ? toCents(value) * pax
          : toCents(value);
    return Math.max(cents, 0);
  });
  const totalFeeCents = feeCents.reduce((sum, c) => sum + c, 0);
  const serviceChargeCents = Math.max(toCents(num(input.serviceCharge)), 0);
  const totalCents = taxableCents + totalTaxCents + totalFeeCents + serviceChargeCents;

  const paidCents = (input.payments ?? []).reduce(
    (sum, payment) => sum + toCents(num(payment.amount)),
    0
  );

  return {
    lineAmounts: lineCents.map(fromCents),
    subtotal: fromCents(subtotalCents),
    discountAmounts: discountCents.map(fromCents),
    totalDiscount: fromCents(totalDiscountCents),
    taxableAmount: fromCents(taxableCents),
    taxAmounts: taxCents.map(fromCents),
    totalTax: fromCents(totalTaxCents),
    feeAmounts: feeCents.map(fromCents),
    totalFee: fromCents(totalFeeCents),
    serviceCharge: fromCents(serviceChargeCents),
    total: fromCents(totalCents),
    totalPaid: fromCents(paidCents),
    balance: fromCents(totalCents - paidCents),
  };
}

/** Adds money amounts exactly, in whole centavos. Blank/NaN count as 0. */
export function sumCents(values: unknown[]): number {
  return values.reduce<number>((sum, value) => sum + toCents(num(value)), 0);
}

export type InstallmentStatus = "paid" | "partial" | "unpaid";

export type InstallmentProgress = {
  paid: number;
  remaining: number;
  status: InstallmentStatus;
};

/**
 * Applies the total paid to the installments and says how much of each is
 * paid. The result lines up with the input order.
 *
 * A schedule can cover just the balance left when it was made (e.g. the
 * customer paid a downpayment before anyone scheduled the rest). The part
 * of the total that isn't scheduled -- total less the installments -- is
 * taken as paid before the schedule, so payments cover it first, then the
 * installments, earliest due date first (ties keep their order). A
 * schedule that covers the whole total leaves nothing unscheduled.
 */
export function applyPaymentsToInstallments(
  installments: Array<Partial<SoaInstallment>>,
  totalPaid: number,
  total: number
): InstallmentProgress[] {
  const order = installments
    .map((installment, index) => ({ index, dueDate: installment.dueDate ?? "" }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.index - b.index);

  const unscheduledCents = Math.max(toCents(num(total)) - sumCents(installments.map((i) => i.amount)), 0);
  let leftCents = Math.max(toCents(totalPaid) - unscheduledCents, 0);
  const progress: InstallmentProgress[] = new Array(installments.length);
  for (const { index } of order) {
    const amountCents = Math.max(toCents(num(installments[index].amount)), 0);
    const paidCents = Math.min(amountCents, leftCents);
    leftCents -= paidCents;
    progress[index] = {
      paid: fromCents(paidCents),
      remaining: fromCents(amountCents - paidCents),
      status:
        amountCents > 0 && paidCents === amountCents
          ? "paid"
          : paidCents > 0
            ? "partial"
            : "unpaid",
    };
  }
  return progress;
}

/**
 * How a payment schedule stands against the SOA, all in centavos:
 * - unscheduled: the unpaid balance no installment covers yet -- what a new
 *   installment defaults to. Total less installments less payments, not
 *   below 0.
 * - over: how much the installments add up to more than the total.
 * A schedule is valid when both are 0: it can cover the whole total, or
 * just what's left after the payments already made.
 */
export function scheduleGap(input: {
  installments: Array<Partial<SoaInstallment>>;
  total: number;
  totalPaid: number;
}): { unscheduledCents: number; overCents: number } {
  const totalCents = toCents(num(input.total));
  const scheduledCents = sumCents(input.installments.map((i) => i.amount));
  const paidCents = Math.max(toCents(num(input.totalPaid)), 0);
  return {
    unscheduledCents: Math.max(totalCents - scheduledCents - paidCents, 0),
    overCents: Math.max(scheduledCents - totalCents, 0),
  };
}

/**
 * When the customer's next payment is due: the first installment (by due
 * date) that isn't fully paid, or the SOA's own due date when there's no
 * schedule. Null once nothing is owed, or when no date was set. The
 * database works out the stored next_due_date the same way
 * (statement_next_due_date(), latest in
 * 20261218120005_schedule_covers_balance.sql).
 */
export function computeNextDueDate(input: {
  installments: Array<Partial<SoaInstallment>>;
  dueDate?: string | null;
  balance: number;
  totalPaid: number;
}): string | null {
  if (input.balance <= 0) return null;
  const total = fromCents(toCents(input.balance) + toCents(input.totalPaid));
  const progress = applyPaymentsToInstallments(input.installments, input.totalPaid, total);
  const open = input.installments
    .filter((installment, index) => installment.dueDate && progress[index].remaining > 0)
    .map((installment) => installment.dueDate as string)
    .sort();
  return open[0] ?? (input.dueDate || null);
}

/** "1,234.50" -- always two decimals, en-PH grouping. */
export function formatAmount(value: number): string {
  return value.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** "₱1,234.50" for the admin UI (the PDF uses "PHP" -- see soa-pdf.tsx). */
export function formatPeso(value: number): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}₱${formatAmount(Math.abs(value))}`;
}

/** "VAT (12%)" -- how a tax line is named on the summary and the PDF. */
export function taxLabel(tax: Partial<SoaTax>): string {
  return `${tax.name?.trim() || "Tax"} (${num(tax.rate)}%)`;
}

/**
 * How a fee line is named on the summary and the PDF: "Service fee",
 * "Service fee (500.00 x 4 pax)", "Card fee (3%)".
 */
export function feeLabel(fee: Partial<SoaFee>, pax?: number): string {
  const name = fee.name?.trim() || "Fee";
  if (fee.type === "percent") return `${name} (${num(fee.value)}%)`;
  if (fee.type === "per_pax") {
    const count = Math.max(num(pax), 0);
    return `${name} (${formatAmount(num(fee.value))} × ${count} pax)`;
  }
  return name;
}

/** How a fee is described in settings and on the SOA form's checklist. */
export function feeRateLabel(fee: Partial<SoaFee>): string {
  const value = num(fee.value);
  if (fee.type === "percent") return `${value}% of amount after discounts`;
  if (fee.type === "per_pax") return `${formatPeso(value)} per pax`;
  return `${formatPeso(value)} per SOA`;
}

/** How a discount row is named on the summary and the PDF. */
export function discountLabel(discount: Partial<SoaDiscount>): string {
  const label =
    discount.label?.trim() || (discount.source === "voucher" ? "Unnamed" : "Discount");
  const code = discount.voucherCode?.trim();
  const base =
    discount.source === "voucher"
      ? `Voucher: ${label}${code ? ` (${code})` : ""}`
      : label;
  return discount.type === "percent" && discount.value
    ? `${base} – ${discount.value}%`
    : base;
}
