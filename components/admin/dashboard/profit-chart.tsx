"use client";

import type { TrendRow } from "@/lib/dashboard/data";
import { bucketLabels, countedSales, profitPoint, runningProfit } from "@/lib/dashboard/chart";
import type { TrendBucket } from "@/lib/dashboard/range";
import { formatPeso } from "@/lib/soa/totals";
import { PeriodChart } from "@/components/admin/dashboard/period-chart";
import { latestPoint } from "@/components/admin/dashboard/trend-chart";

function tooltipNote(row: TrendRow): string {
  const { bookings, withCost, future } = row;
  const sales =
    bookings === 0
      ? future
        ? "Still to come"
        : "No sales"
      : withCost === bookings
        ? `${bookings} sale${bookings === 1 ? "" : "s"}`
        : `${withCost} of ${bookings} sale${bookings === 1 ? "" : "s"} counted (costs entered)`;
  return `SOA costs ${formatPeso(row.costs)}\nBusiness costs ${formatPeso(row.businessCosts ?? 0)}\n${sales}`;
}

const sumPesos = (values: number[]) =>
  values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100;

/**
 * Sales and total costs as bars. By month, each month's profit or loss is
 * printed above its bars. By day or week a line has the running total, so it
 * ends on the Profit card's number. No costs is ₱0. Sales without SOA costs entered
 * are left out of the bars and the line (they'd overstate profit) and named
 * under the chart.
 * Colors: reference categorical slots 1 (net sales, as on the trend chart),
 * 5 and 6, validated together in both modes.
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
  const running = bucket !== "month";
  const sales = rows.map(countedSales);
  const leftOut = rows.reduce((sum, row) => sum + row.bookings - row.withCost, 0);
  return (
    <div className="flex flex-col gap-3">
      <PeriodChart
        label={`Sales, costs and ${running ? "profit so far" : "profit"} per ${bucket} ${phrase}. Use the left and right arrow keys to read each ${bucket}. The table under the sales chart has the profit and costs too.`}
        points={rows.map((row, i) => ({ key: row.start, ...labels[i] }))}
        latest={latestPoint(rows)}
        notes={rows.map(tooltipNote)}
        series={[
          {
            label: "Sales",
            type: "bar",
            fill: "fill-[#257de0] dark:fill-[#338ced]",
            stroke: "stroke-[#257de0] dark:stroke-[#338ced]",
            bg: "bg-[#257de0] dark:bg-[#338ced]",
            values: sales.map((s) => s.counted),
          },
          {
            label: "Costs",
            legend: "Costs (SOA + business)",
            type: "bar",
            fill: "fill-[#ee7fac] dark:fill-[#e24d8b]",
            stroke: "stroke-[#ee7fac] dark:stroke-[#e24d8b]",
            bg: "bg-[#ee7fac] dark:bg-[#e24d8b]",
            values: rows.map((row) => sumPesos([row.costs, row.businessCosts ?? 0])),
          },
          ...(running
            ? [
                {
                  label: "Profit so far",
                  legend: "Profit so far (running total)",
                  type: "line" as const,
                  fill: "fill-[#008a17] dark:fill-[#0aac23]",
                  stroke: "stroke-[#008a17] dark:stroke-[#0aac23]",
                  bg: "bg-[#008a17] dark:bg-[#0aac23]",
                  values: runningProfit(rows),
                },
              ]
            : []),
        ]}
        result={
          running
            ? undefined
            : { label: "Profit", legend: "Profit or loss", values: rows.map(profitPoint) }
        }
      />
      {leftOut > 0 ? (
        <p className="text-sm text-muted-foreground">
          {leftOut} sale{leftOut === 1 ? "" : "s"} ({formatPeso(sumPesos(sales.map((s) => s.leftOut)))})
          not counted: no costs entered. See &ldquo;Data to fix&rdquo; below.
        </p>
      ) : null}
    </div>
  );
}
