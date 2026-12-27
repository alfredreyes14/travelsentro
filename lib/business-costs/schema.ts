import { z } from "zod";

export const BUSINESS_COSTS_PATH = "/admin/business-costs";

/** One thing the business paid for: rent, a permit renewal, salaries... */
export const businessCostSchema = z.object({
  description: z.string().trim().min(1, "Please describe this cost").max(120),
  /** The day it counts against profit. */
  costDate: z.iso.date("Please pick a date"),
  amount: z
    .number({ error: "Please enter an amount" })
    .positive("Must be more than 0")
    .max(9_999_999_999, "That amount is too large")
    .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, "Use at most 2 decimal places"),
});

export type BusinessCostValues = z.infer<typeof businessCostSchema>;
export type BusinessCostRow = BusinessCostValues & { id: string };
