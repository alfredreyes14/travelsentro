import { z } from "zod";

import { VOUCHER_STATUSES, VOUCHER_TYPES } from "@/lib/vouchers/status";

// partnerId/code/contactId/expiresAt/templateId are plain optional strings, not
// .nullable() -- mirrors destination-form-schema.ts's photoStoragePath
// convention: "" means unset in the form, converted to null at the
// actions/vouchers.ts boundary right before the insert/update.
export const voucherFormSchema = z.object({
  type: z.enum(VOUCHER_TYPES, { error: "Please select a voucher type" }),
  partnerId: z.string().optional(),
  title: z.string().min(1, "Please enter a title"),
  valueLabel: z.string().min(1, "Please describe the voucher's value"),
  code: z.string().optional(),
  contactId: z.string().optional(),
  status: z.enum(VOUCHER_STATUSES, { error: "Please select a status" }),
  expiresAt: z.string().optional(),
  templateId: z.string().optional(),
});

export type VoucherFormValues = z.infer<typeof voucherFormSchema>;

/** Most vouchers one print run can make (one PDF page each). */
export const MAX_VOUCHER_BATCH = 500;

/**
 * "Generate vouchers": a print run of new, unassigned vouchers on one
 * design, numbered in order.
 */
export const voucherBatchSchema = z.object({
  count: z
    .number({ error: "Please enter how many" })
    .int("Whole numbers only")
    .min(1, "At least 1")
    .max(MAX_VOUCHER_BATCH, `At most ${MAX_VOUCHER_BATCH} at a time`),
  type: z.enum(VOUCHER_TYPES, { error: "Please select a voucher type" }),
  partnerId: z.string().optional(),
  title: z.string().trim().min(1, "Please enter a title"),
  valueLabel: z.string().trim().min(1, "Please describe the voucher's value"),
  templateId: z.string().min(1, "Please pick a design"),
  expiresAt: z.string().optional(),
});

export type VoucherBatchValues = z.infer<typeof voucherBatchSchema>;
