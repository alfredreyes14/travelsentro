import { z } from "zod";

/** Up to 3 decimal places, e.g. 12 or 0.5 or 1.875 (matches numeric(6,3)). */
function hasAtMostThreeDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6;
}

export const taxFormSchema = z.object({
  name: z.string().trim().min(1, "Please name this tax").max(60),
  rate: z
    .number({ error: "Please enter a rate" })
    .positive("Must be more than 0")
    .max(100, "Can't be more than 100%")
    .refine(hasAtMostThreeDecimals, "Use at most 3 decimal places"),
  isActive: z.boolean(),
  defaultOn: z.boolean(),
});

export type TaxFormValues = z.infer<typeof taxFormSchema>;

export type TaxRow = TaxFormValues & { id: string; updatedAt: string };
