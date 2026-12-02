import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type SoaPayment,
} from "@/components/admin/soa/soa-form-schema";
import type { ReceiptFormValues } from "@/components/admin/receipts/receipt-form-schema";
import type { Tables, TablesInsert } from "@/types/database";

type ReceiptRow = Tables<"receipts">;

/** The receipt columns needed to show an AR as a payment. */
export const RECEIPT_PAYMENT_COLUMNS =
  "id, receipt_no, receipt_date, amount, method, reference, purpose" as const;

export type ReceiptPaymentRow = Pick<
  ReceiptRow,
  "id" | "receipt_no" | "receipt_date" | "amount" | "method" | "reference" | "purpose"
>;

function toMethod(value: string | null): PaymentMethod | "" {
  return (PAYMENT_METHODS as readonly string[]).includes(value ?? "")
    ? (value as PaymentMethod)
    : "";
}

/** An AR as a payment on its SOA (form summary, SOA PDF, receipt PDF). */
export function receiptToPayment(row: ReceiptPaymentRow): SoaPayment {
  return {
    receiptId: row.id,
    receiptNo: row.receipt_no,
    date: row.receipt_date,
    amount: Number(row.amount),
    method: toMethod(row.method),
    reference: row.reference ?? "",
    purpose: row.purpose ?? "",
  };
}

/** Oldest first, as they print on the SOA. */
export function sortPayments(payments: SoaPayment[]): SoaPayment[] {
  return [...payments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.receiptNo.localeCompare(b.receiptNo)
  );
}

export function receiptRowToFormValues(
  row: Pick<
    ReceiptRow,
    "statement_id" | "receipt_date" | "amount" | "method" | "reference" | "purpose"
  >
): ReceiptFormValues {
  return {
    statementId: row.statement_id,
    receiptDate: row.receipt_date,
    amount: Number(row.amount),
    method: toMethod(row.method),
    reference: row.reference ?? "",
    purpose: row.purpose ?? "",
  };
}

/** receipt_no and created_by are set by the database, never sent from here. */
export function receiptValuesToRow(
  values: ReceiptFormValues
): Pick<
  TablesInsert<"receipts">,
  "statement_id" | "receipt_date" | "amount" | "method" | "reference" | "purpose"
> {
  return {
    statement_id: values.statementId,
    receipt_date: values.receiptDate,
    amount: values.amount,
    method: values.method || null,
    reference: values.reference?.trim() || null,
    purpose: values.purpose?.trim() || null,
  };
}
