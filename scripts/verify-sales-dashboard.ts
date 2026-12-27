/**
 * Pure-logic checks for the sales dashboard: the period wording used in the
 * Profit tile, and the charts' axis and line maths. No network access.
 *
 * Run via `npm run verify:sales-dashboard`.
 */
import assert from "node:assert/strict";

import {
  bucketLabels,
  compactPeso,
  countedSales,
  lineSegments,
  niceScale,
  profitPoint,
  runningProfit,
  subtractPesos,
} from "../lib/dashboard/chart";
import { resolveRange, trendBucket } from "../lib/dashboard/range";

const checks: Array<[string, () => void]> = [
  [
    "each preset has its own wording; unknown ones mean this month",
    () => {
      const phrase = (range?: string) => resolveRange({ range }).phrase;
      assert.equal(phrase(), "this month");
      assert.equal(phrase("nope"), "this month");
      assert.equal(phrase("last_month"), "last month");
      assert.equal(phrase("this_quarter"), "this quarter");
      assert.equal(phrase("this_year"), "this year");
      assert.equal(phrase("last_12_months"), "in the last 12 months");
    },
  ],
  [
    "custom ranges name their dates",
    () => {
      const range = resolveRange({ from: "2026-01-05", to: "2026-02-10" });
      assert.equal(range.preset, "custom");
      assert.equal(range.label, "Jan 5, 2026 – Feb 10, 2026");
      assert.equal(range.phrase, "from Jan 5, 2026 to Feb 10, 2026");
      assert.equal(resolveRange({ from: "2026-01-05", to: "2026-01-05" }).phrase, "on Jan 5, 2026");
    },
  ],
  [
    "the axis always includes zero, and covers losses",
    () => {
      assert.deepEqual(niceScale([310000]).ticks, [0, 100000, 200000, 300000, 400000]);
      assert.deepEqual(niceScale([240000, -60000]).ticks, [-100000, 0, 100000, 200000, 300000]);
      assert.deepEqual(niceScale([-900]).ticks, [-1000, -750, -500, -250, 0]);
      assert.deepEqual(niceScale([0, 0]).ticks, [0, 250, 500, 750, 1000]);
      assert.deepEqual(niceScale([]).ticks, [0, 250, 500, 750, 1000]);
    },
  ],
  [
    "axis labels aren't rounded to a different number",
    () => {
      assert.deepEqual([0, 900, 2500, 850000, 1250000, -100000].map(compactPeso), [
        "₱0", "₱900", "₱2.5K", "₱850K", "₱1.25M", "-₱100K",
      ]);
    },
  ],
  [
    "the profit line breaks at months with nothing to show",
    () => {
      assert.deepEqual(lineSegments([5, null, -1, 0, null, null]), [[[0, 5]], [[2, -1], [3, 0]]]);
      assert.deepEqual(lineSegments([null, null]), []);
    },
  ],
  [
    "the charts go by day, week or month to suit the range",
    () => {
      assert.equal(trendBucket("2026-12-01", "2026-12-31"), "day");
      assert.equal(trendBucket("2026-12-01", "2027-01-01"), "week");
      assert.equal(trendBucket("2026-07-01", "2026-09-30"), "week");
      assert.equal(trendBucket("2026-01-01", "2026-12-31"), "month");
    },
  ],
  [
    "a day, week or month cut by the range names its dates",
    () => {
      const name = (start: string, end: string, bucket: "day" | "week" | "month") =>
        bucketLabels([{ start, end }], bucket)[0].name;
      assert.equal(name("2026-12-05", "2026-12-05", "day"), "Dec 5, 2026");
      assert.equal(name("2026-12-07", "2026-12-13", "week"), "Dec 7 – 13, 2026");
      assert.equal(name("2026-11-30", "2026-12-06", "week"), "Nov 30 – Dec 6, 2026");
      assert.equal(name("2026-12-28", "2027-01-03", "week"), "Dec 28, 2026 – Jan 3, 2027");
      assert.equal(name("2026-02-01", "2026-02-28", "month"), "February 2026");
      assert.equal(name("2025-12-28", "2025-12-31", "month"), "Dec 28 – 31, 2025");
    },
  ],
  [
    "profit is after business costs; no costs is 0; empty future dates stay empty",
    () => {
      const row = { future: false, bookings: 0, profit: 0, businessCosts: 0 };
      assert.equal(profitPoint(row), 0);
      assert.equal(profitPoint({ ...row, bookings: 2 }), 0);
      assert.equal(profitPoint({ ...row, future: true }), null);
      assert.equal(profitPoint({ ...row, future: true, businessCosts: 500 }), -500);
      assert.equal(profitPoint({ ...row, bookings: 2, profit: 5000, businessCosts: 1200 }), 3800);
      assert.equal(profitPoint({ ...row, bookings: 2, profit: 5000 }), 5000);
      assert.equal(profitPoint({ ...row, businessCosts: null }), null);
      assert.equal(subtractPesos(0.3, 0.1), 0.2);
    },
  ],
  [
    "running profit ends on the range's profit, and skips empty future dates",
    () => {
      const row = { future: false, bookings: 0, profit: 0, businessCosts: 0 };
      assert.deepEqual(
        runningProfit([
          { ...row, businessCosts: 15000 },
          row,
          { ...row, bookings: 1, profit: 20000.1 },
          { ...row, businessCosts: 12500.3 },
          { ...row, future: true },
          { ...row, future: true, businessCosts: 100 },
        ]),
        [-15000, -15000, 5000.1, -7500.2, null, -7600.2]
      );
    },
  ],
  [
    "sales without costs entered are split from the counted ones",
    () => {
      assert.deepEqual(countedSales({ netSales: 29000, costs: 15000, profit: 5000 }), { counted: 20000, leftOut: 9000 });
      assert.deepEqual(countedSales({ netSales: 9000, costs: 0, profit: 0 }), { counted: 0, leftOut: 9000 });
    },
  ],
];

let failed = 0;
for (const [name, check] of checks) {
  try {
    check();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
}
if (failed > 0) process.exit(1);
