import { z } from "zod";

import { SERVICE_KEYS } from "@/lib/crm/services";
import { defaultExclusionLine } from "@/lib/soa/default-exclusion";
import { computeSoaTotals, isPricedLine, scheduleGap } from "@/lib/soa/totals";

export { isPricedLine };

/** Whole centavos only -- 1234.5 and 1234.56 pass, 1234.567 doesn't. */
function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

export const money = z
  .number({ error: "Please enter an amount" })
  .refine(hasAtMostTwoDecimals, "Use at most 2 decimal places");

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please pick a date");

export const SOA_DISCOUNT_SOURCES = ["discount", "voucher"] as const;
export type SoaDiscountSource = (typeof SOA_DISCOUNT_SOURCES)[number];

export const SOA_DISCOUNT_TYPES = ["amount", "percent"] as const;
export type SoaDiscountType = (typeof SOA_DISCOUNT_TYPES)[number];

/**
 * Every line on an SOA sits in one of two sections, which print as
 * INCLUSIONS: and EXCLUSIONS:.
 * - Inclusions: a price is optional. A priced inclusion (e.g. "Adult" 1 x
 *   51,935) counts toward the total; one without a price is a plain line
 *   (e.g. "Daily hotel breakfast").
 * - Exclusions: not counted unless "Add to total" is on (e.g. travel tax
 *   collected by the agency), then they carry qty x unit price like an item.
 * `priced` is that switch for both sections. A line can instead be a small
 * note (kind "note"): small print with no price, e.g. a conversion rate.
 */
export const SOA_LINE_SECTIONS = ["inclusion", "exclusion"] as const;
export type SoaLineSection = (typeof SOA_LINE_SECTIONS)[number];

export const SOA_LINE_SECTION_LABELS: Record<SoaLineSection, string> = {
  inclusion: "Inclusions",
  exclusion: "Exclusions",
};

export const SOA_LINE_KINDS = ["item", "note"] as const;
export type SoaLineKind = (typeof SOA_LINE_KINDS)[number];

export const soaLineItemSchema = z
  .object({
    section: z.enum(SOA_LINE_SECTIONS),
    kind: z.enum(SOA_LINE_KINDS),
    description: z.string().trim().min(1, "Please type this line"),
    priced: z.boolean(),
    // Priced lines only. Optional here so unpriced lines can leave them blank.
    quantity: z
      .number({ error: "Please enter a quantity" })
      .int("Use a whole number")
      .positive("Quantity must be more than 0")
      .optional(),
    unitPrice: money.min(0, "Price can't be negative").optional(),
    // Printed under the quantity, e.g. "Adults".
    unitLabel: z.string().trim().max(30, "Keep it under 30 characters").optional(),
    // Exclusions only: tagged as optional for the customer; prints a red
    // "*OPTIONAL" after the line. Display only -- the total is set by `priced`.
    optional: z.boolean().optional(),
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

/** A fresh line for a section: an inclusion starts priced, an exclusion doesn't. */
export function newSoaLine(section: SoaLineSection, kind: SoaLineKind = "item"): SoaLineItem {
  if (kind === "note") return { section, kind, description: "", priced: false };
  return section === "inclusion"
    ? { section, kind, description: "", priced: true, quantity: 1, unitPrice: undefined, unitLabel: "" }
    : { section, kind, description: "", priced: false };
}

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

/** How a payment was made. "" = not recorded. */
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

/**
 * A payment received on an SOA. Payments are Acknowledgement Receipts
 * (the receipts table): made in the Receipts module and linked to one SOA,
 * never typed into the SOA itself.
 */
export type SoaPayment = {
  receiptId: string;
  receiptNo: string;
  date: string;
  amount: number;
  method?: PaymentMethod | "";
  reference?: string;
  /** What the payment is for (e.g. "Downpayment – Boracay 3D2N"). */
  purpose?: string;
};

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
  // Every SOA is for a customer in the CRM.
  contactId: z.string().min(1, "Pick the customer this SOA is for"),
  quoteId: z.string().optional(),
  issueDate: isoDate,
  dueDate: z.union([isoDate, z.literal("")]).optional(),
  remarks: z.string().optional(),
  // What the SOA is for, e.g. "Shanghai + Beijing Twin Cities".
  description: z.string().trim().max(200, "Keep it under 200 characters").optional(),
  // Booking details (for sales reports; not printed except travel dates).
  serviceType: z
    .union([z.enum(SERVICE_KEYS), z.literal("")], { error: "Pick a service" })
    .refine((value): boolean => value !== "", "Pick a service"),
  // What the service is, when it's "Other". Dropped for any other service.
  serviceOther: z.string().trim().max(100, "Keep it under 100 characters").optional(),
  packageId: z.string().optional(),
  travelStart: z.union([isoDate, z.literal("")]).optional(),
  travelEnd: z.union([isoDate, z.literal("")]).optional(),
  pax: z
    .number()
    .int("Use a whole number")
    .positive("Must be at least 1")
    .optional(),
};

const otherServiceNamed = {
  check: (v: { serviceType: string; serviceOther?: string }) =>
    v.serviceType !== "other" || Boolean(v.serviceOther?.trim()),
  params: {
    message: "Type what the service is",
    path: ["serviceOther"],
  },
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

const soaFormBaseSchema = z
  .object({
    ...soaHeaderShape,
    lineItems: z
      .array(soaLineItemSchema)
      .refine((items) => items.some(isPricedLine), "Add at least one line with a price"),
    discounts: z.array(soaDiscountSchema),
    // A fixed amount added after taxes (not taxed). Blank = none.
    serviceCharge: money.min(0, "Can't be negative").optional(),
    installments: z.array(soaInstallmentSchema),
    // Free-text payment terms printed on this SOA (new lines kept).
    paymentTerms: z.string().max(2000, "Keep it under 2,000 characters").optional(),
    taxes: z.array(soaTaxSchema),
    fees: z.array(soaFeeSchema),
  })
  .refine(dueAfterIssue.check, dueAfterIssue.params)
  .refine(otherServiceNamed.check, otherServiceNamed.params)
  .refine(travelEndAfterStart.check, travelEndAfterStart.params)
  .refine((v) => !v.fees.some((fee) => fee.type === "per_pax") || (v.pax ?? 0) > 0, {
    message: "A per-pax fee is ticked. Enter the number of pax.",
    path: ["pax"],
  });

/**
 * An SOA built in the SOA maker, checked against what its ARs already
 * paid. A payment schedule must cover the unpaid balance and can't add up
 * to more than the total: so it can cover the whole total, or only what's
 * left after a payment made before the schedule (see
 * applyPaymentsToInstallments). Either way "next due" and the printed
 * schedule never disagree with the balance.
 */
export function soaFormSchemaFor(totalPaid: number) {
  return soaFormBaseSchema.superRefine((values, ctx) => {
    if (values.installments.length === 0) return;
    const { unscheduledCents, overCents } = scheduleGap({
      installments: values.installments,
      total: computeSoaTotals(values).total,
      totalPaid,
    });
    if (unscheduledCents > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["installments"],
        message: "The payment schedule must cover the balance.",
      });
    } else if (overCents > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["installments"],
        message: "The payment schedule can't add up to more than the total.",
      });
    }
  });
}

/** An SOA with nothing paid yet (a new one): a schedule covers the total. */
export const soaFormSchema = soaFormSchemaFor(0);

/** An SOA issued before this system: amounts are typed in, not computed. */
export const previousSoaFormSchema = z
  .object({
    ...soaHeaderShape,
    originalNo: z.string().optional(),
    totalAmount: money.min(0, "Amount can't be negative"),
  })
  .refine(dueAfterIssue.check, dueAfterIssue.params)
  .refine(otherServiceNamed.check, otherServiceNamed.params)
  .refine(travelEndAfterStart.check, travelEndAfterStart.params);

export type SoaLineItem = z.infer<typeof soaLineItemSchema>;
export type SoaDiscount = z.infer<typeof soaDiscountSchema>;
export type SoaInstallment = z.infer<typeof soaInstallmentSchema>;
export type SoaTax = z.infer<typeof soaTaxSchema>;
export type SoaFee = z.infer<typeof soaFeeSchema>;
export type SoaFormValues = z.infer<typeof soaFormSchema>;
export type PreviousSoaFormValues = z.infer<typeof previousSoaFormSchema>;

/** What an SOA prints: its form values plus the ARs linked to it. */
export type SoaPrintValues = SoaFormValues & { payments: SoaPayment[] };

export const SOA_KINDS = ["generated", "previous"] as const;
export type SoaKind = (typeof SOA_KINDS)[number];

/** Today in Manila as YYYY-MM-DD (en-CA formats dates that way). */
export function todayInManila(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

const emptyBookingValues = {
  serviceType: "" as const,
  serviceOther: "",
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
    description: "",
    issueDate: todayInManila(),
    dueDate: "",
    serviceCharge: undefined,
    // Blank, not 0, so there's nothing to delete before typing a price.
    lineItems: [newSoaLine("inclusion"), defaultExclusionLine()],
    discounts: [],
    installments: [],
    paymentTerms: "",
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
    description: "",
    issueDate: todayInManila(),
    dueDate: "",
    remarks: "",
    originalNo: "",
    totalAmount: undefined as unknown as number,
  };
}
