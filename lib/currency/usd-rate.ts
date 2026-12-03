import { z } from "zod";

/** Up to 4 decimal places, e.g. 58.25 or 58.1234 (matches numeric(12,4)). */
function hasAtMostFourDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 10_000) - value * 10_000) < 1e-6;
}

export const usdRateFormSchema = z.object({
  phpRate: z
    .number({ error: "Please enter a rate" })
    .positive("Must be more than 0")
    .max(10_000, "That's too large")
    .refine(hasAtMostFourDecimals, "Use at most 4 decimal places"),
});

export type UsdRateFormValues = z.infer<typeof usdRateFormSchema>;

/** The saved USD rate: pesos per 1 US dollar. */
export type UsdRate = { phpRate: number; updatedAt: string };

/** USD -> PHP, rounded to the centavo. */
export function usdToPhp(amountUsd: number, phpRate: number): number {
  return Math.round(amountUsd * phpRate * 100) / 100;
}
