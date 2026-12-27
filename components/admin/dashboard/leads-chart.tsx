"use client";

import type { LeadsTrend, TrendRow } from "@/lib/dashboard/data";
import { bucketLabels } from "@/lib/dashboard/chart";
import type { TrendBucket } from "@/lib/dashboard/range";
import { PeriodChart } from "@/components/admin/dashboard/period-chart";
import { latestPoint } from "@/components/admin/dashboard/trend-chart";

/**
 * New leads vs confirmed bookings over the chosen dates: grouped bars on one
 * axis of whole numbers. Colors: reference categorical slots 3 and 7, unlike
 * the other two charts' and validated in both modes.
 */
export function LeadsChart({
  rows,
  leads,
  bucket,
  phrase,
}: {
  rows: TrendRow[] | null;
  leads: LeadsTrend | null;
  bucket: TrendBucket;
  /** The range inside a sentence: "this month". */
  phrase: string;
}) {
  if (!rows || !leads) {
    return (
      <p className="text-sm text-muted-foreground">
        The chart couldn&apos;t load. Refresh the page to try again.
      </p>
    );
  }
  const labels = bucketLabels(rows, bucket);
  const newLeads = rows.map((row) => (row.future ? null : (leads[row.start] ?? 0)));
  return (
    <figure className="flex flex-col gap-3">
      <PeriodChart
        label={`New leads and bookings per ${bucket} ${phrase}. Use the left and right arrow keys to read each ${bucket}, or open the table below.`}
        unit="count"
        points={rows.map((row, i) => ({ key: row.start, ...labels[i] }))}
        latest={latestPoint(rows)}
        notes={rows.map((row) => (row.future ? "Still to come" : ""))}
        series={[
          {
            label: "New leads",
            legend: "New leads (by the date they first reached out)",
            type: "bar",
            fill: "fill-[#00b894] dark:fill-[#00a888]",
            stroke: "stroke-[#00b894] dark:stroke-[#00a888]",
            bg: "bg-[#00b894] dark:bg-[#00a888]",
            values: newLeads,
          },
          {
            label: "Bookings",
            legend: "Bookings (confirmed SOAs, by statement date)",
            type: "bar",
            fill: "fill-[#6a4ce2] dark:fill-[#9887ef]",
            stroke: "stroke-[#6a4ce2] dark:stroke-[#9887ef]",
            bg: "bg-[#6a4ce2] dark:bg-[#9887ef]",
            values: rows.map((row) => row.bookings),
          },
        ]}
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium capitalize">{bucket}</th>
                <th className="py-1 font-medium">New leads</th>
                <th className="py-1 font-medium">Bookings</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.start} className="border-t">
                  <td className="py-1 text-left">{labels[i].name}</td>
                  <td>{newLeads[i] ?? "—"}</td>
                  <td>{row.bookings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
