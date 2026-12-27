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
 * Profit per month as a line. It covers only SOAs with costs entered, so a
 * month without any is left empty rather than shown as ₱0. Costs are in the
 * table under the sales chart. Color: reference categorical slot 6, unlike
 * the trend chart's two.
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
      label="Profit per month for the last 12 months. Use the left and right arrow keys to read each month. The table under the sales chart has the same numbers."
      months={rows.map((row) => row.month)}
      notes={rows.map(costedNote)}
      series={[
        {
          label: "Profit",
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
