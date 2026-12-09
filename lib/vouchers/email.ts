import { z } from "zod";

import { soaEmailSchema } from "@/lib/soa/email-schema";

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
  return `Please find attached your TravelSentro voucher: ${voucher.title} (${voucher.valueLabel}).\n\nJust show it (printed or on your phone) when you book with us. If you have any questions, reply to this email or message us on WhatsApp or Facebook.\n\nThank you!`;
}
