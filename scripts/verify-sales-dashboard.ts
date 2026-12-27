/**
 * Pure-logic checks for the sales dashboard: the period wording and
 * comparison dates, and the charts' axis and line maths. No network access.
 *
 * Run via `npm run verify:sales-dashboard`.
 */
import assert from "node:assert/strict";
import { mock } from "node:test";

import {
  bucketLabels,
  compactPeso,
  countedSales,
  dateSpan,
  niceScale,
  profitLabel,
  profitPoint,
  runningProfit,
  stackLabels,
  subtractPesos,
} from "../lib/dashboard/chart";
import { SERVICE_LABELS, toServiceTitle } from "../lib/crm/services";
import { resolveRange, trendBucket } from "../lib/dashboard/range";

const checks: Array<[string, () => void]> = [
  [
    "typed services show with each word capitalised",
    () => {
      assert.equal(toServiceTitle("dummy ticket"), "Dummy Ticket");
      assert.equal(toServiceTitle(" DUMMY\n ticket "), "Dummy Ticket");
      assert.equal(toServiceTitle("traveler's insurance"), "Traveler's Insurance");
      for (const label of Object.values(SERVICE_LABELS)) assert.equal(toServiceTitle(label), label);
    },
  ],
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
    "a period that isn't over is compared up to the same day",
    () => {
      const previous = (today: string, range?: string) => {
        mock.timers.enable({ apis: ["Date"], now: new Date(`${today}T12:00:00+08:00`) });
        try {
          const { from, to } = resolveRange({ range }).previous;
          return `${from} ${to}`;
        } finally {
          mock.timers.reset();
        }
      };
      assert.equal(previous("2026-12-10"), "2026-11-01 2026-11-10");
      assert.equal(previous("2026-12-01"), "2026-11-01 2026-11-01");
      // Over, or on its last day: the whole month before, even if longer or shorter.
      assert.equal(previous("2026-12-31"), "2026-11-01 2026-11-30");
      assert.equal(previous("2027-02-28"), "2027-01-01 2027-01-31");
      assert.equal(previous("2027-03-30"), "2027-02-01 2027-02-28");
      assert.equal(previous("2026-12-10", "last_month"), "2026-10-01 2026-10-31");
      assert.equal(previous("2026-12-10", "this_quarter"), "2026-07-01 2026-09-10");
      assert.equal(previous("2026-06-30", "this_quarter"), "2026-01-01 2026-03-31");
      assert.equal(previous("2026-12-10", "this_year"), "2025-01-01 2025-12-10");
      assert.equal(previous("2028-12-10", "this_year"), "2027-01-01 2027-12-10");
      assert.equal(previous("2026-12-10", "last_12_months"), "2024-12-11 2025-12-10");
    },
  ],
  [
    "a custom range is compared with the same number of days just before",
    () => {
      mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T12:00:00+08:00") });
      try {
        const previous = (from: string, to: string) => resolveRange({ from, to }).previous;
        assert.deepEqual(previous("2026-11-11", "2026-11-20"), { from: "2026-11-01", to: "2026-11-10" });
        // Dec 6 to 10 so far: 5 days.
        assert.deepEqual(previous("2026-12-06", "2026-12-25"), { from: "2026-12-01", to: "2026-12-05" });
      } finally {
        mock.timers.reset();
      }
      assert.equal(dateSpan("2026-11-01", "2026-11-10"), "Nov 1 – 10, 2026");
    },
  ],
  [
    "counts have whole-number ticks",
    () => {
      assert.deepEqual(niceScale([1], true).ticks, [0, 1]);
      assert.deepEqual(niceScale([3, 0], true).ticks, [0, 1, 2, 3]);
      assert.deepEqual(niceScale([9], true).ticks, [0, 5, 10]);
      assert.deepEqual(niceScale([90], true).ticks, [0, 25, 50, 75, 100]);
      assert.deepEqual(niceScale([], true).ticks, [0, 1, 2, 3, 4]);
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
    "profit labels that would touch move up; the others stay put",
    () => {
      const at = (x: number, y: number) => ({ x, y, width: 50 });
      assert.deepEqual(stackLabels([at(0, 100), at(28, 95), at(56, 95), at(200, 100)], 14), [100, 86, 72, 100]);
      assert.deepEqual(stackLabels([at(0, 100), at(28, 60)], 14), [100, 60]);
      assert.deepEqual(stackLabels([at(0, 100.1), at(28, 86.1), at(10, 100.1)], 14).map(Math.round), [100, 86, 72]);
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
    "profit above the bars shows its sign, to one decimal",
    () => {
      assert.deepEqual([27500, -7500, 0, 900, 1234567, -2000.5].map(profitLabel), [
        "+₱27.5K", "-₱7.5K", "₱0", "+₱900", "+₱1.2M", "-₱2K",
      ]);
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
