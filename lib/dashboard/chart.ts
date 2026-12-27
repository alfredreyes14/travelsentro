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

/** Runs of neighbouring values, broken at null, as [index, value] points. */
export function lineSegments(values: Array<number | null>): Array<Array<[number, number]>> {
  const segments: Array<Array<[number, number]>> = [];
  let open = false;
  values.forEach((value, i) => {
    if (value === null) {
      open = false;
      return;
    }
    if (!open) segments.push([]);
    open = true;
    segments[segments.length - 1].push([i, value]);
  });
  return segments;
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
 * Profit to show for one day, week or month. No sales is ₱0. Null when it
 * isn't known: sales without any costs entered, or dates still to come.
 */
export function profitPoint(row: {
  future: boolean;
  bookings: number;
  withCost: number;
  profit: number;
}): number | null {
  if (row.withCost > 0) return row.profit;
  return row.bookings > 0 || row.future ? null : 0;
}
