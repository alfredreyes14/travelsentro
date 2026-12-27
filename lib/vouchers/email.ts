import { z } from "zod";

import { CONTACT_US_LINE, soaEmailSchema } from "@/lib/soa/email-schema";

/** Voucher emails: the subject is set by the server (it has the voucher no.). */
export const voucherEmailSchema = z.object({
  to: soaEmailSchema.shape.to,
  message: soaEmailSchema.shape.message,
});

export type VoucherEmailValues = z.infer<typeof voucherEmailSchema>;

export function voucherEmailSubject(voucherNo: string): string {
  return `Your TravelSentro voucher ${voucherNo}`;
}

/** The send dialog's starting text. */
export function defaultVoucherMessage(voucher: { title: string; valueLabel: string }): string {
  return `Your TravelSentro voucher is attached to this email: ${voucher.title} (${voucher.valueLabel}).\n\nTo use it, show us the voucher when you book, either printed or on your phone.\n\n${CONTACT_US_LINE}\n\nThank you!`;
}
