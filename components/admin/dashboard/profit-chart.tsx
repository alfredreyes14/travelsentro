"use client";

import type { TrendRow } from "@/lib/dashboard/data";
import { MonthChart } from "@/components/admin/dashboard/month-chart";

function costedNote({ bookings, withCost }: TrendRow): string {
  if (bookings === 0) return "No sales this month";
  if (withCost === 0) {
    return `No costs entered for ${bookings === 1 ? "the 1 sale" : `any of the ${bookings} sales`}`;
  }
  return `From ${withCost} of ${bookings} sale${bookings === 1 ? "" : "s"} with costs entered`;
}

/**
 * Costs as bars and profit as a line, per month, on one peso axis. Both
 * cover only SOAs with costs entered, so a month without any is left empty
 * rather than shown as ₱0. Colors: reference categorical slots 7 and 6,
 * validated together in both modes and unlike the trend chart's two.
 */
export function ProfitChart({ rows }: { rows: TrendRow[] }) {
  if (!rows.some((row) => row.withCost > 0)) {
    return (
      <p className="text-sm text-muted-foreground">
        {rows.length === 0
          ? "The chart couldn't load. Refresh the page to try again."
          : "No costs entered yet for sales in the last 12 months."}
      </p>
    );
  }
  return (
    <MonthChart
      label="Costs and profit per month for the last 12 months. Use the left and right arrow keys to read each month. The table under the sales chart has the same numbers."
      months={rows.map((row) => row.month)}
      notes={rows.map(costedNote)}
      series={[
        {
          label: "Costs",
          type: "bar",
          fill: "fill-[#6a4ce2] dark:fill-[#9887ef]",
          stroke: "stroke-[#6a4ce2] dark:stroke-[#9887ef]",
          bg: "bg-[#6a4ce2] dark:bg-[#9887ef]",
          values: rows.map((row) => (row.withCost > 0 ? row.costs : null)),
        },
        {
          label: "Profit",
          legend: "Profit (net sales less costs)",
          type: "line",
          fill: "fill-[#008a17] dark:fill-[#0aac23]",
          stroke: "stroke-[#008a17] dark:stroke-[#0aac23]",
          bg: "bg-[#008a17] dark:bg-[#0aac23]",
          values: rows.map((row) => (row.withCost > 0 ? row.profit : null)),
        },
      ]}
    />
  );
}
