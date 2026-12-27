"use client";

import type { TrendRow } from "@/lib/dashboard/data";
import { bucketLabels, profitPoint } from "@/lib/dashboard/chart";
import type { TrendBucket } from "@/lib/dashboard/range";
import { PeriodChart } from "@/components/admin/dashboard/period-chart";
import { latestPoint } from "@/components/admin/dashboard/trend-chart";

function costedNote({ bookings, withCost, future }: TrendRow): string {
  if (bookings === 0) return future ? "Still to come" : "No sales";
  return `${withCost} of ${bookings} sale${bookings === 1 ? "" : "s"} with SOA costs entered`;
}

/**
 * Costs as bars and profit as a line over the chosen dates. No costs is ₱0.
 * Sales without SOA costs entered add nothing to profit (they'd overstate
 * it), and the tooltip says how many were counted.
 * Colors: reference categorical slots 5, 7 and 6, unlike the trend chart's
 * two, validated together in both modes.
 */
export function ProfitChart({
  rows,
  bucket,
  phrase,
}: {
  rows: TrendRow[] | null;
  bucket: TrendBucket;
  /** The range inside a sentence: "this month". */
  phrase: string;
}) {
  const failed = !rows || rows.some((row) => row.businessCosts === null);
  if (failed || rows.every((row) => profitPoint(row) === null)) {
    return (
      <p className="text-sm text-muted-foreground">
        {failed
          ? "The chart couldn't load. Refresh the page to try again."
          : "These dates are still to come."}
      </p>
    );
  }
  const labels = bucketLabels(rows, bucket);
  return (
    <PeriodChart
      label={`Costs and profit per ${bucket} ${phrase}. Use the left and right arrow keys to read each ${bucket}. The table under the sales chart has the same numbers.`}
      points={rows.map((row, i) => ({ key: row.start, ...labels[i] }))}
      latest={latestPoint(rows)}
      notes={rows.map(costedNote)}
      series={[
        {
          label: "SOA costs",
          legend: "SOA costs (by statement date)",
          type: "bar",
          fill: "fill-[#ee7fac] dark:fill-[#e24d8b]",
          stroke: "stroke-[#ee7fac] dark:stroke-[#e24d8b]",
          bg: "bg-[#ee7fac] dark:bg-[#e24d8b]",
          values: rows.map((row) => row.costs),
        },
        {
          label: "Business costs",
          legend: "Business costs (by cost date)",
          type: "bar",
          fill: "fill-[#6a4ce2] dark:fill-[#9887ef]",
          stroke: "stroke-[#6a4ce2] dark:stroke-[#9887ef]",
          bg: "bg-[#6a4ce2] dark:bg-[#9887ef]",
          values: rows.map((row) => row.businessCosts),
        },
        {
          label: "Profit",
          legend: "Profit after both",
          type: "line",
          fill: "fill-[#008a17] dark:fill-[#0aac23]",
          stroke: "stroke-[#008a17] dark:stroke-[#0aac23]",
          bg: "bg-[#008a17] dark:bg-[#0aac23]",
          values: rows.map(profitPoint),
        },
      ]}
    />
  );
}
