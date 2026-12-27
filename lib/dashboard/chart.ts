/** Pure maths behind the dashboard charts (components/admin/dashboard). */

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
 */
export function niceScale(values: number[]): { min: number; max: number; ticks: number[] } {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  let step = 250;
  if (high > low) {
    const rough = (high - low) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    step = [1, 2, 2.5, 5].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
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
