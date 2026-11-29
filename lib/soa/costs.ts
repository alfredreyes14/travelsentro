import { z } from "zod";

import { sumCents } from "@/lib/soa/totals";

/** Whole centavos only, same rule as SOA amounts. */
function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

/**
 * One supplier cost on an SOA. A single line ("Total cost") is fine when
 * there's no breakdown.
 */
export const costLineSchema = z.object({
  description: z.string().trim().min(1, "Please describe this cost"),
  supplier: z.string().optional(),
  amount: z
    .number({ error: "Please enter an amount" })
    .min(0, "Amount can't be negative")
    .refine(hasAtMostTwoDecimals, "Use at most 2 decimal places"),
});

export const costsFormSchema = z.object({
  lines: z.array(costLineSchema),
});

export type CostLine = z.infer<typeof costLineSchema>;
export type CostsFormValues = z.infer<typeof costsFormSchema>;

/** Exact total in whole centavos, converted back to pesos. */
export function costTotal(lines: Array<Partial<CostLine>>): number {
  return sumCents(lines.map((line) => line.amount)) / 100;
}

/**
 * Profit on one SOA. Sales are counted without taxes (taxes are owed to
 * the government, not earned): profit = (total - taxes) - costs.
 */
export function computeProfit(input: { total: number; tax: number; cost: number }) {
  const netCents = Math.round(input.total * 100) - Math.round(input.tax * 100);
  const profitCents = netCents - Math.round(input.cost * 100);
  return {
    netSales: netCents / 100,
    profit: profitCents / 100,
    /** Profit as a % of net sales; null when there are no sales. */
    margin: netCents > 0 ? Math.round((profitCents / netCents) * 1000) / 10 : null,
  };
}

/** Stored lines -> what the database keeps (blank supplier dropped). */
export function costLinesToRow(lines: CostLine[]) {
  return lines.map((line) => ({
    description: line.description.trim(),
    ...(line.supplier?.trim() ? { supplier: line.supplier.trim() } : {}),
    amount: line.amount,
  }));
}
