import { z } from "zod";

import { SERVICE_KEYS } from "@/lib/crm/services";
import { computeSoaTotals, isPricedLine, sumCents } from "@/lib/soa/totals";

export { isPricedLine };

/** Whole centavos only -- 1234.5 and 1234.56 pass, 1234.567 doesn't. */
function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

const money = z
  .number({ error: "Please enter an amount" })
  .refine(hasAtMostTwoDecimals, "Use at most 2 decimal places");

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please pick a date");

export const SOA_DISCOUNT_SOURCES = ["discount", "voucher"] as const;
export type SoaDiscountSource = (typeof SOA_DISCOUNT_SOURCES)[number];

export const SOA_DISCOUNT_TYPES = ["amount", "percent"] as const;
export type SoaDiscountType = (typeof SOA_DISCOUNT_TYPES)[number];

/**
 * What a line on the SOA is:
 * - item: a priced line (qty x unit price). Rows saved before kinds
 *   existed have no kind and are items.
 * - heading: a bold section title, e.g. "INCLUSIONS:".
 * - text: a plain line with no price, e.g. "*23 kg check-in baggage".
 * - note: a small print line, e.g. "Airline conversion rate: $1 = PHP 65".
 * Only items are counted in the totals.
 */
export const SOA_LINE_KINDS = ["item", "heading", "text", "note"] as const;
export type SoaLineKind = (typeof SOA_LINE_KINDS)[number];

export const SOA_LINE_KIND_LABELS: Record<SoaLineKind, string> = {
  item: "Priced item",
  heading: "Section heading",
  text: "Text line",
  note: "Small note",
};

export const soaLineItemSchema = z
  .object({
    kind: z.enum(SOA_LINE_KINDS).optional(),
    description: z.string().trim().min(1, "Please type this line"),
    // Items only. Optional here so text lines can leave them blank.
    quantity: z
      .number({ error: "Please enter a quantity" })
      .positive("Quantity must be more than 0")
      .refine(hasAtMostTwoDecimals, "Use at most 2 decimal places")
      .optional(),
    unitPrice: money.min(0, "Price can't be negative").optional(),
    // Printed under the quantity, e.g. "Adults".
    unitLabel: z.string().trim().max(30, "Keep it under 30 characters").optional(),
  })
  .superRefine((item, ctx) => {
    if (!isPricedLine(item)) return;
    if (item.quantity === undefined) {
      ctx.addIssue({ code: "custom", path: ["quantity"], message: "Please enter a quantity" });
    }
    if (item.unitPrice === undefined) {
      ctx.addIssue({ code: "custom", path: ["unitPrice"], message: "Please enter an amount" });
    }
  });

export const soaDiscountSchema = z
  .object({
    source: z.enum(SOA_DISCOUNT_SOURCES),
    label: z.string().trim().min(1, "Please name this discount"),
    type: z.enum(SOA_DISCOUNT_TYPES),
    value: money.positive("Must be more than 0"),
    // Voucher discounts only. voucherId is a soft link to the vouchers
    // table (when picked from the list); voucherCode is what prints.
    voucherId: z.string().optional(),
    voucherCode: z.string().optional(),
  })
  .refine((d) => d.type !== "percent" || d.value <= 100, {
    message: "A percentage can't be more than 100",
    path: ["value"],
  });

/** How a payment was made. "" = not recorded (payments before tracking). */
export const PAYMENT_METHODS = [
  "cash",
  "gcash",
  "maya",
  "bank_transfer",
  "card",
  "check",
  "other",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  gcash: "GCash",
  maya: "Maya",
  bank_transfer: "Bank transfer",
  card: "Card",
  check: "Check",
  other: "Other",
};

export const soaPaymentSchema = z.object({
  // Stable id so a receipt stays tied to its payment. New rows get one in
  // the browser; the save fills in any that are missing.
  id: z.string().optional(),
  date: isoDate,
  amount: money.positive("Must be more than 0"),
  method: z.union([z.enum(PAYMENT_METHODS), z.literal("")]).optional(),
  reference: z.string().optional(),
  // What the payment is for, printed on its Acknowledgement Receipt
  // (e.g. "Downpayment – Boracay 3D2N").
  purpose: z.string().max(200, "Keep it under 200 characters").optional(),
});

/**
 * A tax ticked on this SOA, with the rate copied in when it was added --
 * a later change on the tax settings page doesn't touch saved SOAs.
 */
export const soaTaxSchema = z.object({
  taxId: z.string().min(1),
  name: z.string().trim().min(1),
  rate: z.number().positive().max(100),
});

/** One planned payment in an installment schedule. */
export const soaInstallmentSchema = z.object({
  dueDate: isoDate,
  label: z.string().optional(),
  amount: money.positive("Must be more than 0"),
});

// Optional text fields are plain optional strings ("" = unset), converted
// to null at the lib/soa/soa-row.ts boundary -- same as quote-form-schema.
// These fields are shared by both kinds of SOA.
const soaHeaderShape = {
  billToName: z.string().trim().min(1, "Please enter who this is billed to"),
  billToDetails: z.string().optional(),
  contactId: z.string().optional(),
  quoteId: z.string().optional(),
  issueDate: isoDate,
  dueDate: z.union([isoDate, z.literal("")]).optional(),
  remarks: z.string().optional(),
  // What the SOA is for, e.g. "Shanghai + Beijing Twin Cities".
  description: z.string().trim().max(200, "Keep it under 200 characters").optional(),
  // Booking details (for sales reports; not printed except travel dates).
  serviceType: z.union([z.enum(SERVICE_KEYS), z.literal("")]).optional(),
  packageId: z.string().optional(),
  travelStart: z.union([isoDate, z.literal("")]).optional(),
  travelEnd: z.union([isoDate, z.literal("")]).optional(),
  pax: z
    .number()
    .int("Use a whole number")
    .positive("Must be at least 1")
    .optional(),
};

const travelEndAfterStart = {
  check: (v: { travelStart?: string; travelEnd?: string }) =>
    !v.travelStart || !v.travelEnd || v.travelEnd >= v.travelStart,
  params: {
    message: "Return date can't be before the departure date",
    path: ["travelEnd"],
  },
};

const dueAfterIssue = {
  check: (v: { issueDate: string; dueDate?: string }) =>
    !v.dueDate || v.dueDate >= v.issueDate,
  params: {
    message: "Due date can't be before the statement date",
    path: ["dueDate"],
  },
};

/** An SOA built in the SOA maker. */
export const soaFormSchema = z
  .object({
    ...soaHeaderShape,
    lineItems: z
      .array(soaLineItemSchema)
      .refine((items) => items.some(isPricedLine), "Add at least one priced item"),
    discounts: z.array(soaDiscountSchema),
    // A fixed amount added after taxes (not taxed). Blank = none.
    serviceCharge: money.min(0, "Can't be negative").optional(),
    payments: z.array(soaPaymentSchema),
    installments: z.array(soaInstallmentSchema),
    taxes: z.array(soaTaxSchema),
  })
  .refine(dueAfterIssue.check, dueAfterIssue.params)
  .refine(travelEndAfterStart.check, travelEndAfterStart.params)
  .superRefine((values, ctx) => {
    // A schedule must add up to exactly what's billed, so "next due" and
    // the printed schedule never disagree with the total.
    if (values.installments.length === 0) return;
    const scheduledCents = sumCents(values.installments.map((i) => i.amount));
    const totalCents = Math.round(computeSoaTotals(values).total * 100);
    if (scheduledCents !== totalCents) {
      ctx.addIssue({
        code: "custom",
        path: ["installments"],
        message: "The installments must add up to the total amount.",
      });
    }
  });

/** An SOA issued before this system: amounts are typed in, not computed. */
export const previousSoaFormSchema = z
  .object({
    ...soaHeaderShape,
    originalNo: z.string().optional(),
    totalAmount: money.min(0, "Amount can't be negative"),
    payments: z.array(soaPaymentSchema),
  })
  .refine(dueAfterIssue.check, dueAfterIssue.params)
  .refine(travelEndAfterStart.check, travelEndAfterStart.params);

export type SoaLineItem = z.infer<typeof soaLineItemSchema>;
export type SoaDiscount = z.infer<typeof soaDiscountSchema>;
export type SoaPayment = z.infer<typeof soaPaymentSchema>;
export type SoaInstallment = z.infer<typeof soaInstallmentSchema>;
export type SoaTax = z.infer<typeof soaTaxSchema>;
export type SoaFormValues = z.infer<typeof soaFormSchema>;
export type PreviousSoaFormValues = z.infer<typeof previousSoaFormSchema>;

export const SOA_KINDS = ["generated", "previous"] as const;
export type SoaKind = (typeof SOA_KINDS)[number];

/** Today in Manila as YYYY-MM-DD (en-CA formats dates that way). */
export function todayInManila(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

/** A fresh payment row's id; the save fills in any that are missing. */
export function newPaymentId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "";
}

const emptyBookingValues = {
  serviceType: "" as const,
  packageId: "",
  travelStart: "",
  travelEnd: "",
  pax: undefined,
};

/** defaultTaxes: the taxes set to "on by default" on the tax settings page. */
export function emptySoaValues(defaultTaxes: SoaTax[] = []): SoaFormValues {
  return {
    ...emptyBookingValues,
    billToName: "",
    billToDetails: "",
    contactId: "",
    quoteId: "",
    description: "",
    issueDate: todayInManila(),
    dueDate: "",
    serviceCharge: undefined,
    // Blank, not 0, so there's nothing to delete before typing a price.
    lineItems: [{ kind: "item", description: "", quantity: 1, unitPrice: undefined, unitLabel: "" }],
    discounts: [],
    payments: [],
    installments: [],
    taxes: defaultTaxes,
    remarks: "",
  };
}

export function emptyPreviousSoaValues(): PreviousSoaFormValues {
  return {
    ...emptyBookingValues,
    billToName: "",
    billToDetails: "",
    contactId: "",
    quoteId: "",
    description: "",
    issueDate: todayInManila(),
    dueDate: "",
    remarks: "",
    originalNo: "",
    totalAmount: undefined as unknown as number,
    payments: [],
  };
}
