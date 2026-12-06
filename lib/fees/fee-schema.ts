import { z } from "zod";

import { FEE_TYPES, type FeeType } from "@/components/admin/soa/soa-form-schema";

export { FEE_TYPES, type FeeType };

export const FEE_TYPE_LABELS: Record<FeeType, string> = {
  fixed: "Fixed amount per SOA",
  per_pax: "Fixed amount per pax",
  percent: "Percentage of amount after discounts",
};

function hasAtMostDecimals(value: number, places: number): boolean {
  const factor = 10 ** places;
  return Math.abs(Math.round(value * factor) - value * factor) < 1e-6;
}

export const feeFormSchema = z
  .object({
    name: z.string().trim().min(1, "Please name this fee").max(60),
    type: z.enum(FEE_TYPES),
    value: z
      .number({ error: "Please enter an amount" })
      .positive("Must be more than 0")
      .max(1_000_000, "That's too large"),
    isActive: z.boolean(),
    defaultOn: z.boolean(),
  })
  .superRefine((fee, ctx) => {
    if (fee.type === "percent") {
      if (fee.value > 100) {
        ctx.addIssue({ code: "custom", path: ["value"], message: "Can't be more than 100%" });
      } else if (!hasAtMostDecimals(fee.value, 3)) {
        ctx.addIssue({ code: "custom", path: ["value"], message: "Use at most 3 decimal places" });
      }
    } else if (!hasAtMostDecimals(fee.value, 2)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Use at most 2 decimal places" });
    }
  });

export type FeeFormValues = z.infer<typeof feeFormSchema>;

export type FeeRow = FeeFormValues & { id: string; updatedAt: string };
