import { z } from "zod";

export const soaEmailSchema = z.object({
  to: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email address")),
  subject: z.string().trim().min(1, "Please enter a subject").max(200),
  message: z.string().trim().min(1, "Please enter a message").max(5000),
});

export type SoaEmailValues = z.infer<typeof soaEmailSchema>;

/** How to reach us: closes every default document email (SOA, receipt, voucher). */
export const CONTACT_US_LINE =
  "If you have any questions, reply to this email or message us on WhatsApp or Facebook.";

/**
 * The send dialog's starting text. SoaEmail adds "Hi {name}," and the
 * sign-off around it.
 */
export function defaultSoaEmail(soa: { soaNo: string; originalNo: string | null }) {
  const number = soa.originalNo ?? soa.soaNo;
  return {
    subject: `Statement of Account ${number} – TravelSentro`,
    message: `Your Statement of Account (${number}) is attached to this email. Please review the details and let us know if anything needs correcting.\n\n${CONTACT_US_LINE}\n\nThank you!`,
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
  return `Thank you for your payment of ${amountLabel}. Your Acknowledgement Receipt is attached to this email for your records.\n\n${CONTACT_US_LINE}`;
}
