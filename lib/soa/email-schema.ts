import { z } from "zod";

export const soaEmailSchema = z.object({
  to: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email address")),
  subject: z.string().trim().min(1, "Please enter a subject").max(200),
  message: z.string().trim().min(1, "Please enter a message").max(5000),
});

export type SoaEmailValues = z.infer<typeof soaEmailSchema>;

/** The send dialog's starting text. */
export function defaultSoaEmail(soa: { soaNo: string; originalNo: string | null }) {
  const number = soa.originalNo ?? soa.soaNo;
  return {
    subject: `Statement of Account ${number} – TravelSentro`,
    message: `Please find attached your Statement of Account (${number}).\n\nIf you have any questions, just reply to this email or message us on WhatsApp or Facebook.\n\nThank you!`,
  };
}

/** Receipt emails: the subject is set by the server (it has the receipt no.). */
export const receiptEmailSchema = z.object({
  to: soaEmailSchema.shape.to,
  message: soaEmailSchema.shape.message,
});

export type ReceiptEmailValues = z.infer<typeof receiptEmailSchema>;

/** The receipt dialog's starting text. "PHP" matches the PDF. */
export function defaultReceiptMessage(amountLabel: string): string {
  return `Thank you for your payment of ${amountLabel}. Please find attached your Acknowledgement Receipt.\n\nIf you have any questions, just reply to this email or message us on WhatsApp or Facebook.`;
}
