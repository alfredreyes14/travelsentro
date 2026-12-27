import { z } from "zod";

import { templateFieldsSchema } from "./template-fields";

/** Designs are PNG or JPEG, up to 15 MB. */
export const TEMPLATE_CONTENT_TYPES = ["image/png", "image/jpeg"] as const;
export const MAX_TEMPLATE_BYTES = 15 * 1024 * 1024;

export function isTemplateContentType(type: string): type is (typeof TEMPLATE_CONTENT_TYPES)[number] {
  return (TEMPLATE_CONTENT_TYPES as readonly string[]).includes(type);
}

export const MISSING_BACK_MESSAGE = "Please upload the back of the design too.";

/** Where designs are kept in the private bucket. */
export const TEMPLATE_KEY_PREFIX = "voucher-templates/";

export const voucherTemplateSchema = z.object({
  name: z.string().trim().min(1, "Please name the design").max(100),
  widthMm: z
    .number({ error: "Please enter the printed width" })
    .min(20, "At least 20 mm")
    .max(600, "At most 600 mm"),
  fields: templateFieldsSchema,
});

export type VoucherTemplateValues = z.infer<typeof voucherTemplateSchema>;
