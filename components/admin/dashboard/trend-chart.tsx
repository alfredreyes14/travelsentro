"use client";

import type { TrendRow } from "@/lib/dashboard/data";
import { bucketLabels, profitPoint, runningProfit } from "@/lib/dashboard/chart";
import type { TrendBucket } from "@/lib/dashboard/range";
import { formatPeso } from "@/lib/soa/totals";
import { PeriodChart } from "@/components/admin/dashboard/period-chart";

/** The point that has today; the last one when the range is all past. */
export const latestPoint = (rows: TrendRow[]) =>
  Math.max(0, rows.findLastIndex((row) => !row.future));

/**
 * Net sales vs cash collected over the chosen dates: grouped bars on one peso axis.
 * The table below also has costs and profit.
 * Colors: reference categorical slots 1-2, validated in both modes.
 */
export function TrendChart({
  rows,
  bucket,
  phrase,
}: {
  rows: TrendRow[] | null;
  bucket: TrendBucket;
  /** The range inside a sentence: "this month". */
  phrase: string;
}) {
  if (!rows) {
    return (
      <p className="text-sm text-muted-foreground">
        The chart couldn&apos;t load. Refresh the page to try again.
      </p>
    );
  }
  const labels = bucketLabels(rows, bucket);
  const profit = rows.map(profitPoint);
  // The profit chart's line is a running total, except by month.
  const soFar = bucket === "month" ? null : runningProfit(rows);
  return (
    <figure className="flex flex-col gap-3">
      <PeriodChart
        label={`Net sales and cash collected per ${bucket} ${phrase}. Use the left and right arrow keys to read each ${bucket}, or open the table below.`}
        points={rows.map((row, i) => ({ key: row.start, ...labels[i] }))}
        latest={latestPoint(rows)}
        notes={rows.map((row) =>
          row.bookings === 0
            ? "No confirmed bookings"
            : `${row.bookings} confirmed booking${row.bookings === 1 ? "" : "s"}`
        )}
        series={[
          {
            label: "Net sales",
            legend: "Net sales (confirmed SOAs, by statement date)",
            type: "bar",
            fill: "fill-[#257de0] dark:fill-[#338ced]",
            stroke: "stroke-[#257de0] dark:stroke-[#338ced]",
            bg: "bg-[#257de0] dark:bg-[#338ced]",
            values: rows.map((row) => row.netSales),
          },
          {
            label: "Cash collected",
            legend: "Cash collected (by payment date)",
            type: "bar",
            fill: "fill-[#f47230] dark:fill-[#e76624]",
            stroke: "stroke-[#f47230] dark:stroke-[#e76624]",
            bg: "bg-[#f47230] dark:bg-[#e76624]",
            values: rows.map((row) => row.collected),
          },
        ]}
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[760px] text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium capitalize">{bucket}</th>
                <th className="py-1 font-medium">Bookings</th>
                <th className="py-1 font-medium">Net sales</th>
                <th className="py-1 font-medium">SOA costs*</th>
                <th className="py-1 font-medium">Business costs</th>
                <th className="py-1 font-medium">Profit*</th>
                {soFar ? <th className="py-1 font-medium">Profit so far*</th> : null}
                <th className="py-1 font-medium">Collected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.start} className="border-t">
                  <td className="py-1 text-left">{labels[i].name}</td>
                  <td>{row.bookings}</td>
                  <td>{formatPeso(row.netSales)}</td>
                  <td>{formatPeso(row.costs)}</td>
                  <td>{row.businessCosts === null ? "—" : formatPeso(row.businessCosts)}</td>
                  <td>
                    {profit[i] === null ? "—" : formatPeso(profit[i])}
                    {row.withCost < row.bookings ? (
                      <span className="text-muted-foreground"> ({row.withCost}/{row.bookings})</span>
                    ) : null}
                  </td>
                  {soFar ? <td>{soFar[i] === null ? "—" : formatPeso(soFar[i])}</td> : null}
                  <td>{formatPeso(row.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-muted-foreground">
            *SOA costs and profit count only SOAs with costs entered (shown as costed/total when some
            are missing). Profit is after business costs.
          </p>
        </div>
      </details>
    </figure>
  );
}
