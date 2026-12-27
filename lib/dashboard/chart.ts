/** Pure maths behind the dashboard charts (components/admin/dashboard). */

import { endOfMonth, format, isSameDay, isSameMonth, isSameYear, parseISO, startOfMonth } from "date-fns";

import type { TrendBucket } from "./range";

/** Short peso label for the axis: ₱1.25M, ₱850K, ₱2.5K, ₱900. */
export function compactPeso(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const short = (n: number) => String(Number(n.toFixed(2)));
  if (abs >= 1_000_000) return `${sign}₱${short(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}₱${short(abs / 1_000)}K`;
  return `${sign}₱${short(abs)}`;
}

/** Profit above a day, week or month's bars: "+₱27.5K", "-₱7.5K" or "₱0". To one decimal, so it fits. */
export function profitLabel(value: number): string {
  const size = Math.abs(value) >= 1_000_000 ? 1_000_000 : Math.abs(value) >= 1_000 ? 1_000 : 1;
  const short = compactPeso((Math.round((value / size) * 10) / 10) * size);
  return value > 0 ? `+${short}` : short;
}

/**
 * An axis that covers every value and always includes zero, with ticks on
 * round numbers (1, 2, 2.5 or 5 x 10^n apart). Goes below zero for losses.
 * `whole` is for counts: no ticks between whole numbers.
 */
export function niceScale(values: number[], whole = false): { min: number; max: number; ticks: number[] } {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  let step = whole ? 1 : 250;
  if (high > low) {
    const rough = (high - low) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    step = [1, 2, 2.5, 5].map((m) => m * power).find((s) => s >= rough && (!whole || Number.isInteger(s))) ??
      Math.max(10 * power, whole ? 1 : 0);
  }
  const first = Math.floor(low / step);
  const last = high > low ? Math.ceil(high / step) : 4;
  // "|| 0" turns -0 into 0.
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step || 0);
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

/**
 * Where to print labels so none cover each other: a label that would touch an
 * earlier one moves up until it's clear. x is the middle, y the baseline.
 */
export function stackLabels(
  labels: Array<{ x: number; y: number; width: number }>,
  lineHeight: number
): number[] {
  const placed: Array<{ x: number; y: number; width: number }> = [];
  for (const label of labels) {
    const near = placed.filter((p) => Math.abs(p.x - label.x) < (p.width + label.width) / 2);
    let y = label.y;
    for (;;) {
      const hit = near.find((p) => Math.abs(p.y - y) < lineHeight - 0.01);
      if (!hit) break;
      y = hit.y - lineHeight;
    }
    placed.push({ ...label, y });
  }
  return placed.map((p) => p.y);
}

/** "Dec 7 – 13, 2026": two dates without repeating the month or year. */
export function dateSpan(from: string, to: string): string {
  const start = parseISO(from);
  const end = parseISO(to);
  if (isSameDay(start, end)) return format(start, "MMM d, yyyy");
  return isSameYear(start, end)
    ? `${format(start, "MMM d")} – ${format(end, isSameMonth(start, end) ? "d, yyyy" : "MMM d, yyyy")}`
    : `${format(start, "MMM d, yyyy")} – ${format(end, "MMM d, yyyy")}`;
}

/** Text for one bar or point: `tick` under the axis, `name` in the tooltip and table. */
export function bucketLabels(
  rows: Array<{ start: string; end: string }>,
  bucket: TrendBucket
): Array<{ tick: string; name: string }> {
  return rows.map((row) => {
    const start = parseISO(row.start);
    const end = parseISO(row.end);
    const days = dateSpan(row.start, row.end);
    if (bucket !== "month") return { tick: format(start, "MMM d"), name: days };
    // The year only where a month name could be read as another year's.
    const tick = format(start, rows.length > 8 && rows.length <= 12 ? "MMM" : "MMM yy");
    const whole = isSameDay(start, startOfMonth(start)) && isSameDay(end, endOfMonth(end));
    return { tick, name: whole ? format(start, "MMMM yyyy") : days };
  });
}

/**
 * Profit to show for one day, week or month: profit of the SOAs with costs
 * entered, less the business costs. No sales and no costs is ₱0. Null for
 * dates still to come with nothing on them, or when the business costs
 * couldn't load.
 */
export function profitPoint(row: {
  future: boolean;
  bookings: number;
  profit: number;
  businessCosts: number | null;
}): number | null {
  if (row.businessCosts === null) return null;
  if (row.future && row.bookings === 0 && row.businessCosts === 0) return null;
  return subtractPesos(row.profit, row.businessCosts);
}

/**
 * Profit from the start of the range up to each row, so the last point is the
 * range's profit. Null where the row itself has nothing to show.
 */
export function runningProfit(rows: Array<Parameters<typeof profitPoint>[0]>): Array<number | null> {
  let cents = 0;
  return rows.map((row) => {
    const profit = profitPoint(row);
    if (profit === null) return null;
    cents += Math.round(profit * 100);
    return cents / 100;
  });
}

/**
 * Net sales split into those counted in profit (SOAs with costs entered,
 * whose sales are their profit plus their costs) and those left out.
 */
export function countedSales(row: { netSales: number; costs: number; profit: number }) {
  const counted = Math.round(row.profit * 100) + Math.round(row.costs * 100);
  return { counted: counted / 100, leftOut: (Math.round(row.netSales * 100) - counted) / 100 };
}

/** a - b in whole centavos, so 0.3 - 0.1 is 0.2. */
export function subtractPesos(a: number, b: number): number {
  return (Math.round(a * 100) - Math.round(b * 100)) / 100;
}
