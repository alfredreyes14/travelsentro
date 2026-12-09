import { z } from "zod";

import {
  PAYMENT_METHODS,
  isoDate,
  money,
  todayInManila,
} from "@/components/admin/soa/soa-form-schema";

/**
 * An Acknowledgement Receipt (AR): one payment received towards one SOA.
 * The receipt no. (<2-digit year>-100001, e.g. 26-100001) is set by the database on the first
 * save and never changes, so the date can't move to another year after.
 */
export const receiptFormSchema = z.object({
  statementId: z.uuid({ error: "Please pick the SOA this payment is for" }),
  receiptDate: isoDate,
  amount: money.positive("Must be more than 0"),
  method: z.union([z.enum(PAYMENT_METHODS), z.literal("")]).optional(),
  reference: z.string().optional(),
  // Printed on the AR (e.g. "Downpayment – Boracay 3D2N").
  purpose: z.string().max(200, "Keep it under 200 characters").optional(),
});

export type ReceiptFormValues = z.infer<typeof receiptFormSchema>;

export function emptyReceiptValues(statementId = ""): ReceiptFormValues {
  return {
    statementId,
    receiptDate: todayInManila(),
    amount: undefined as unknown as number,
    method: "",
    reference: "",
    purpose: "",
  };
}
