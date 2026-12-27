"use client";

import { format, parseISO } from "date-fns";

import type { TrendRow } from "@/lib/dashboard/data";
import { formatPeso } from "@/lib/soa/totals";
import { MonthChart } from "@/components/admin/dashboard/month-chart";

/**
 * Net sales vs cash collected per month: grouped bars on one peso axis.
 * The table below also has the costs and profit of the chart after it.
 * Colors: reference categorical slots 1-2, validated in both modes.
 */
export function TrendChart({ rows }: { rows: TrendRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The chart couldn&apos;t load. Refresh the page to try again.
      </p>
    );
  }
  return (
    <figure className="flex flex-col gap-3">
      <MonthChart
        label="Net sales and cash collected per month for the last 12 months. Use the left and right arrow keys to read each month, or open the table below."
        months={rows.map((row) => row.month)}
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
          <table className="w-full min-w-[560px] text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Month</th>
                <th className="py-1 font-medium">Bookings</th>
                <th className="py-1 font-medium">Net sales</th>
                <th className="py-1 font-medium">Costs*</th>
                <th className="py-1 font-medium">Profit*</th>
                <th className="py-1 font-medium">Collected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.month} className="border-t">
                  <td className="py-1 text-left">{format(parseISO(row.month), "MMM yyyy")}</td>
                  <td>{row.bookings}</td>
                  <td>{formatPeso(row.netSales)}</td>
                  <td>{row.withCost > 0 && row.costs !== null ? formatPeso(row.costs) : "—"}</td>
                  <td>
                    {row.withCost > 0 ? formatPeso(row.profit) : "—"}
                    {row.withCost > 0 && row.withCost < row.bookings ? (
                      <span className="text-muted-foreground"> ({row.withCost}/{row.bookings})</span>
                    ) : null}
                  </td>
                  <td>{formatPeso(row.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-muted-foreground">
            *Costs and profit count only SOAs with costs entered (shown as costed/total when some are
            missing).
          </p>
        </div>
      </details>
    </figure>
  );
}
