import { z } from "zod";

import {
  soaDiscountSchema,
  soaFeeSchema,
  SOA_LINE_SECTIONS,
  soaInstallmentSchema,
  soaTaxSchema,
  type PreviousSoaFormValues,
  type SoaLineItem,
  type SoaLineSection,
  type SoaFormValues,
  type SoaKind,
  type SoaPayment,
  type SoaPrintValues,
} from "@/components/admin/soa/soa-form-schema";
import { toServiceKeys } from "@/lib/crm/services";
import { computeSoaTotals } from "@/lib/soa/totals";
import type { Tables, TablesInsert } from "@/types/database";

type StatementRow = Tables<"statements">;

/**
 * Columns the SOA forms own -- everything except id/soa_no/kind/file/audit.
 * amount_paid and next_due_date aren't here: the database works them out
 * from the SOA's Acknowledgement Receipts (statements_set_paid trigger).
 */
export type SoaRowPatch = Pick<
  TablesInsert<"statements">,
  | "bill_to_name"
  | "bill_to_details"
  | "contact_id"
  | "quote_id"
  | "issue_date"
  | "due_date"
  | "line_items"
  | "discounts"
  | "installments"
  | "payment_terms"
  | "remarks"
  | "original_no"
  | "total_amount"
  | "taxes"
  | "subtotal_amount"
  | "discount_amount"
  | "tax_amount"
  | "fees"
  | "fee_amount"
  | "service_type"
  | "service_other"
  | "package_id"
  | "travel_start"
  | "travel_end"
  | "pax"
  | "description"
  | "service_charge"
>;

export type SoaContentRow = Pick<
  StatementRow,
  | "bill_to_name"
  | "bill_to_details"
  | "contact_id"
  | "quote_id"
  | "issue_date"
  | "due_date"
  | "line_items"
  | "discounts"
  | "installments"
  | "payment_terms"
  | "remarks"
  | "taxes"
  | "fees"
  | "service_type"
  | "service_other"
  | "package_id"
  | "travel_start"
  | "travel_end"
  | "pax"
  | "description"
  | "service_charge"
>;

export type PreviousSoaContentRow = Pick<
  StatementRow,
  | "bill_to_name"
  | "bill_to_details"
  | "contact_id"
  | "quote_id"
  | "issue_date"
  | "due_date"
  | "remarks"
  | "original_no"
  | "total_amount"
  | "service_type"
  | "service_other"
  | "package_id"
  | "travel_start"
  | "travel_end"
  | "pax"
  | "description"
>;

/**
 * Stored lines, including the older shapes: plain priced items (no section
 * or kind, from before sections), and the headings / text lines briefly
 * offered before this. Read loosely here and turned into the current shape
 * by storedLinesToValues -- the form schema checks the result.
 */
const storedLineSchema = z.object({
  section: z.enum(SOA_LINE_SECTIONS).optional(),
  kind: z.enum(["item", "note", "heading", "text"]).optional(),
  description: z.string(),
  priced: z.boolean().optional(),
  quantity: z.number().optional(),
  unitPrice: z.number().optional(),
  unitLabel: z.string().optional(),
  optional: z.boolean().optional(),
});

/**
 * Re-validates jsonb on the way OUT of the database with the same item
 * schemas the form writes with -- a row that no longer matches must fail
 * loudly rather than print an SOA with missing lines (same as quotes).
 */
const storedSchema = z.object({
  lineItems: z.array(storedLineSchema),
  discounts: z.array(soaDiscountSchema),
  installments: z.array(soaInstallmentSchema),
  taxes: z.array(soaTaxSchema),
  fees: z.array(soaFeeSchema),
});

const blankToNull = (value: string | undefined) => value?.trim() || null;

export function toSoaKind(value: string): SoaKind {
  return value === "previous" ? "previous" : "generated";
}

function headerToRow(values: {
  billToName: string;
  billToDetails?: string;
  contactId?: string;
  quoteId?: string;
  issueDate: string;
  dueDate?: string;
  remarks?: string;
  description?: string;
  serviceType?: string;
  serviceOther?: string;
  packageId?: string;
  travelStart?: string;
  travelEnd?: string;
  pax?: number;
}) {
  return {
    service_type: values.serviceType || null,
    service_other: values.serviceType === "other" ? blankToNull(values.serviceOther) : null,
    package_id: values.packageId || null,
    travel_start: values.travelStart || null,
    travel_end: values.travelEnd || null,
    pax: typeof values.pax === "number" && Number.isFinite(values.pax) ? values.pax : null,
    bill_to_name: values.billToName.trim(),
    bill_to_details: blankToNull(values.billToDetails),
    contact_id: values.contactId || null,
    quote_id: values.quoteId || null,
    issue_date: values.issueDate,
    due_date: values.dueDate || null,
    remarks: blankToNull(values.remarks),
    description: blankToNull(values.description),
  };
}

function headerToValues(row: SoaContentRow | PreviousSoaContentRow) {
  return {
    billToName: row.bill_to_name,
    billToDetails: row.bill_to_details ?? "",
    contactId: row.contact_id ?? "",
    quoteId: row.quote_id ?? "",
    issueDate: row.issue_date,
    dueDate: row.due_date ?? "",
    remarks: row.remarks ?? "",
    description: row.description ?? "",
    serviceType: toServiceKeys(row.service_type ? [row.service_type] : [])[0] ?? ("" as const),
    serviceOther: row.service_other ?? "",
    packageId: row.package_id ?? "",
    travelStart: row.travel_start ?? "",
    travelEnd: row.travel_end ?? "",
    pax: row.pax ?? undefined,
  };
}

/** Installments are stored in due-date order, which is how they print. */
function sortInstallments<T extends { dueDate: string }>(installments: T[]): T[] {
  return [...installments].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * Line items as stored. A priced line keeps qty/price (and its unit label
 * when set); an unpriced line or small note keeps only its text.
 */
function lineItemsToRow(items: SoaLineItem[]) {
  return items.map((item) => {
    const base = {
      section: item.section,
      description: item.description.trim(),
      // Only exclusions can be tagged optional; kept only when on.
      ...(item.section === "exclusion" && item.kind !== "note" && item.optional
        ? { optional: true }
        : {}),
    };
    if (item.kind === "note") return { ...base, kind: "note" as const };
    if (!item.priced) return { ...base, priced: false };
    return {
      ...base,
      priced: true,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      ...(item.unitLabel?.trim() ? { unitLabel: item.unitLabel.trim() } : {}),
    };
  });
}

/**
 * Older rows -> sections: lines without a section follow the last heading
 * ("EXCLUSIONS:" switches to exclusions), starting in inclusions. Those
 * headings are dropped (the PDF prints its own); any other heading and every
 * text line becomes an unpriced line, so no text is lost.
 */
export function storedLinesToValues(
  stored: Array<z.infer<typeof storedLineSchema>>
): SoaLineItem[] {
  let section: SoaLineSection = "inclusion";
  const lines: SoaLineItem[] = [];
  for (const item of stored) {
    if (item.section) section = item.section;
    if (item.kind === "heading") {
      if (/exclu/i.test(item.description)) {
        section = "exclusion";
        continue;
      }
      if (/inclu/i.test(item.description)) {
        section = "inclusion";
        continue;
      }
    }
    const lineSection = item.section ?? section;
    const optional = lineSection === "exclusion" && item.optional ? { optional: true } : {};
    if (item.kind === "note") {
      lines.push({ section: lineSection, kind: "note", description: item.description, priced: false });
    } else if (item.kind === "heading" || item.kind === "text" || item.priced === false) {
      lines.push({
        section: lineSection,
        kind: "item",
        description: item.description,
        priced: false,
        ...optional,
      });
    } else {
      lines.push({
        section: lineSection,
        kind: "item",
        description: item.description,
        priced: true,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unitLabel: item.unitLabel ?? "",
        ...optional,
      });
    }
  }
  return lines;
}

/**
 * A generated SOA's row. The amounts are computed here from the validated
 * rows -- the browser never supplies them.
 *
 * subtotal_amount includes the fees and the service charge, so the stored
 * parts still add up (total = subtotal - discounts + taxes) and reports
 * that show subtotal - discounts = net sales stay right. fee_amount and
 * service_charge are also kept on their own.
 */
export function soaValuesToRow(values: SoaFormValues): SoaRowPatch {
  const totals = computeSoaTotals(values);
  return {
    ...headerToRow(values),
    original_no: null,
    service_charge: totals.serviceCharge,
    subtotal_amount: totals.subtotal + totals.totalFee + totals.serviceCharge,
    discount_amount: totals.totalDiscount,
    tax_amount: totals.totalTax,
    fee_amount: totals.totalFee,
    total_amount: totals.total,
    taxes: values.taxes.map((tax) => ({
      taxId: tax.taxId,
      name: tax.name.trim(),
      rate: tax.rate,
    })),
    fees: values.fees.map((fee) => ({
      feeId: fee.feeId,
      name: fee.name.trim(),
      type: fee.type,
      value: fee.value,
    })),
    installments: sortInstallments(values.installments).map((installment) => ({
      dueDate: installment.dueDate,
      amount: installment.amount,
      ...(installment.label?.trim() ? { label: installment.label.trim() } : {}),
    })),
    payment_terms: blankToNull(values.paymentTerms),
    line_items: lineItemsToRow(values.lineItems),
    discounts: values.discounts.map((discount) => ({
      source: discount.source,
      label: discount.label.trim(),
      type: discount.type,
      value: discount.value,
      // Voucher fields are kept only on voucher rows, so switching a row
      // back to a plain discount doesn't leave a stale voucher behind.
      ...(discount.source === "voucher"
        ? {
            ...(discount.voucherId ? { voucherId: discount.voucherId } : {}),
            ...(discount.voucherCode?.trim()
              ? { voucherCode: discount.voucherCode.trim() }
              : {}),
          }
        : {}),
    })),
  };
}

/** A previous SOA's row: amounts as typed, no line items. */
export function previousSoaValuesToRow(values: PreviousSoaFormValues): SoaRowPatch {
  return {
    ...headerToRow(values),
    original_no: blankToNull(values.originalNo),
    service_charge: 0,
    subtotal_amount: values.totalAmount,
    discount_amount: 0,
    tax_amount: 0,
    fee_amount: 0,
    total_amount: values.totalAmount,
    line_items: [],
    discounts: [],
    installments: [],
    payment_terms: null,
    taxes: [],
    fees: [],
  };
}

/** Throws ZodError if the stored jsonb doesn't match the form schema. */
export function soaRowToFormValues(row: SoaContentRow): SoaFormValues {
  const stored = storedSchema.parse({
    lineItems: row.line_items,
    discounts: row.discounts,
    installments: row.installments,
    taxes: row.taxes,
    fees: row.fees,
  });

  return {
    ...headerToValues(row),
    lineItems: storedLinesToValues(stored.lineItems),
    serviceCharge: Number(row.service_charge) > 0 ? Number(row.service_charge) : undefined,
    discounts: stored.discounts.map((discount) => ({
      ...discount,
      voucherId: discount.voucherId ?? "",
      voucherCode: discount.voucherCode ?? "",
    })),
    installments: stored.installments.map((installment) => ({
      ...installment,
      label: installment.label ?? "",
    })),
    paymentTerms: row.payment_terms ?? "",
    taxes: stored.taxes,
    fees: stored.fees,
  };
}

export function previousSoaRowToFormValues(
  row: PreviousSoaContentRow
): PreviousSoaFormValues {
  return {
    ...headerToValues(row),
    originalNo: row.original_no ?? "",
    totalAmount: Number(row.total_amount),
  };
}

/**
 * A previous SOA as printable SOA values, for when it has no attached file
 * (or for the email attachment): one line for the original statement and
 * its payments.
 */
export function previousSoaToPrintValues(
  row: PreviousSoaContentRow,
  payments: SoaPayment[]
): SoaPrintValues {
  const values = previousSoaRowToFormValues(row);
  return {
    ...headerToValues(row),
    lineItems: [
      {
        section: "inclusion",
        kind: "item",
        priced: true,
        description: values.originalNo
          ? `Statement of Account ${values.originalNo}`
          : "Statement of Account",
        quantity: 1,
        unitPrice: values.totalAmount,
      },
    ],
    discounts: [],
    payments,
    installments: [],
    taxes: [],
    fees: [],
  };
}

/** The values the PDF prints for any statement row, with its ARs. */
export function statementToPrintValues(
  row: StatementRow,
  payments: SoaPayment[]
): SoaPrintValues {
  return toSoaKind(row.kind) === "previous"
    ? previousSoaToPrintValues(row, payments)
    : { ...soaRowToFormValues(row), payments };
}
