import { z } from "zod";

import { SERVICE_KEYS } from "@/lib/crm/services";
import { computeSoaTotals, sumCents } from "@/lib/soa/totals";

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

export const soaLineItemSchema = z.object({
  description: z.string().trim().min(1, "Please describe this item"),
  quantity: z
    .number({ error: "Please enter a quantity" })
    .positive("Quantity must be more than 0")
    .refine(hasAtMostTwoDecimals, "Use at most 2 decimal places"),
  unitPrice: money.min(0, "Price can't be negative"),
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

export const FEE_TYPES = ["fixed", "per_pax", "percent"] as const;
export type FeeType = (typeof FEE_TYPES)[number];

/**
 * A fee ticked on this SOA, with its type and value copied in when it was
 * added -- a later change on the fees settings page doesn't touch saved
 * SOAs. value is pesos (fixed, per_pax) or a percent (percent).
 */
export const soaFeeSchema = z.object({
  feeId: z.string().min(1),
  name: z.string().trim().min(1),
  type: z.enum(FEE_TYPES),
  value: z.number().positive(),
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
    lineItems: z.array(soaLineItemSchema).min(1, "Add at least one line item"),
    discounts: z.array(soaDiscountSchema),
    payments: z.array(soaPaymentSchema),
    installments: z.array(soaInstallmentSchema),
    taxes: z.array(soaTaxSchema),
    fees: z.array(soaFeeSchema),
  })
  .refine(dueAfterIssue.check, dueAfterIssue.params)
  .refine(travelEndAfterStart.check, travelEndAfterStart.params)
  .refine((v) => !v.fees.some((fee) => fee.type === "per_pax") || (v.pax ?? 0) > 0, {
    message: "A per-pax fee is ticked. Enter the number of pax.",
    path: ["pax"],
  })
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
export type SoaFee = z.infer<typeof soaFeeSchema>;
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

/** defaultTaxes/defaultFees: those set to "ticked on new SOAs" in settings. */
export function emptySoaValues(
  defaultTaxes: SoaTax[] = [],
  defaultFees: SoaFee[] = []
): SoaFormValues {
  return {
    ...emptyBookingValues,
    billToName: "",
    billToDetails: "",
    contactId: "",
    quoteId: "",
    issueDate: todayInManila(),
    dueDate: "",
    // Blank, not 0, so there's nothing to delete before typing a price.
    lineItems: [{ description: "", quantity: 1, unitPrice: undefined as unknown as number }],
    discounts: [],
    payments: [],
    installments: [],
    taxes: defaultTaxes,
    fees: defaultFees,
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
    issueDate: todayInManila(),
    dueDate: "",
    remarks: "",
    originalNo: "",
    totalAmount: undefined as unknown as number,
    payments: [],
  };
}
