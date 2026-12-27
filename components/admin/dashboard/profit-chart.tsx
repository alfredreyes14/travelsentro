"use client";

import type { TrendRow } from "@/lib/dashboard/data";
import { bucketLabels, profitPoint } from "@/lib/dashboard/chart";
import type { TrendBucket } from "@/lib/dashboard/range";
import { PeriodChart } from "@/components/admin/dashboard/period-chart";
import { latestPoint } from "@/components/admin/dashboard/trend-chart";

function costedNote({ bookings, withCost, future }: TrendRow): string {
  if (bookings === 0) return future ? "Still to come" : "No sales";
  if (withCost === 0) {
    return `No costs entered for ${bookings === 1 ? "the 1 sale" : `any of the ${bookings} sales`}`;
  }
  return `From ${withCost} of ${bookings} sale${bookings === 1 ? "" : "s"} with costs entered`;
}

/**
 * Profit over the chosen dates as a line. No sales is ₱0. Sales without any
 * costs entered leave a gap, because their profit isn't known. Costs are in
 * the table under the sales chart. Color: reference categorical slot 6,
 * unlike the trend chart's two.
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
  const hasSales = rows?.some((row) => row.bookings > 0);
  const hasCosts = rows?.some((row) => row.withCost > 0);
  if (!rows || (hasSales && !hasCosts) || rows.every((row) => profitPoint(row) === null)) {
    return (
      <p className="text-sm text-muted-foreground">
        {!rows
          ? "The chart couldn't load. Refresh the page to try again."
          : hasSales
            ? `No costs entered yet for sales ${phrase}.`
            : "These dates are still to come."}
      </p>
    );
  }
  const labels = bucketLabels(rows, bucket);
  return (
    <PeriodChart
      label={`Profit per ${bucket} ${phrase}. Use the left and right arrow keys to read each ${bucket}. The table under the sales chart has the same numbers.`}
      points={rows.map((row, i) => ({ key: row.start, ...labels[i] }))}
      latest={latestPoint(rows)}
      notes={rows.map(costedNote)}
      series={[
        {
          label: "Profit",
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
