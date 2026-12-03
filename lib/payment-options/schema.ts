import { z } from "zod";

/** A bank account / e-wallet as edited on the Payment Options page. */
export const paymentOptionFormSchema = z.object({
  name: z.string().trim().min(1, "Please name this payment option").max(80),
  accountName: z.string().trim().max(120, "Keep it under 120 characters").optional(),
  accountNumber: z.string().trim().max(60, "Keep it under 60 characters").optional(),
  details: z.string().trim().max(500, "Keep it under 500 characters").optional(),
  isActive: z.boolean(),
});

export type PaymentOptionFormValues = z.infer<typeof paymentOptionFormSchema>;

export type PaymentOptionRow = PaymentOptionFormValues & { id: string; sortOrder: number };

/** What prints on an SOA. */
export type PaymentOptionForPdf = {
  name: string;
  accountName: string | null;
  accountNumber: string | null;
  details: string | null;
};
