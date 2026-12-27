/**
 * Pure-logic checks for the sales dashboard: the period wording used in the
 * Profit tile, and the charts' axis and line maths. No network access.
 *
 * Run via `npm run verify:sales-dashboard`.
 */
import assert from "node:assert/strict";

import { compactPeso, lineSegments, niceScale } from "../lib/dashboard/chart";
import { resolveRange } from "../lib/dashboard/range";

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
