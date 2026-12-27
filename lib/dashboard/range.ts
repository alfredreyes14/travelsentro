import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  format,
  parseISO,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";

import { todayInManila } from "@/components/admin/soa/soa-form-schema";

export const RANGE_PRESETS = [
  { key: "this_month", label: "This month", phrase: "this month" },
  { key: "last_month", label: "Last month", phrase: "last month" },
  { key: "this_quarter", label: "This quarter", phrase: "this quarter" },
  { key: "this_year", label: "This year", phrase: "this year" },
  { key: "last_12_months", label: "Last 12 months", phrase: "in the last 12 months" },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["key"] | "custom";

export type DateRange = {
  preset: RangePreset;
  from: string;
  to: string;
  label: string;
  /** The range inside a sentence: "25% margin this month". */
  phrase: string;
  /** What to compare with. For a range that isn't over, only as many days as have passed. */
  previous: { from: string; to: string };
};

/** What one bar or point on the charts covers. */
export type TrendBucket = "day" | "week" | "month";

/** Days for up to a month, weeks for up to about a quarter, else months. */
export function trendBucket(from: string, to: string): TrendBucket {
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  if (days <= 31) return "day";
  return days <= 120 ? "week" : "month";
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = (date: Date) => format(date, "yyyy-MM-dd");

/** The same number of days just before the range, or before its days so far. */
function daysBefore(from: string, to: string, today: string) {
  const end = from <= today && today < to ? today : to;
  const length = differenceInCalendarDays(parseISO(end), parseISO(from));
  const prevTo = subDays(parseISO(from), 1);
  return { from: day(subDays(prevTo, length)), to: day(prevTo) };
}

/**
 * The calendar month, quarter or year before the one starting at `from`. When
 * that one isn't over yet, only up to the same day: on Dec 10, "this month"
 * is compared with Nov 1 to 10, not with all of November.
 */
function periodBefore(from: Date, to: Date, today: Date, months: number) {
  const lastDay = subDays(from, 1);
  const sameDay = subMonths(today, months);
  const soFar = day(today) < day(to) && sameDay < lastDay;
  return { from: day(subMonths(from, months)), to: day(soFar ? sameDay : lastDay) };
}

/**
 * The dashboard's date range from the URL (?range= or ?from=&to=), in
 * Manila dates. Defaults to this month.
 */
export function resolveRange(params: { range?: string; from?: string; to?: string }): DateRange {
  const today = parseISO(todayInManila());

  if (
    params.from &&
    params.to &&
    ISO.test(params.from) &&
    ISO.test(params.to) &&
    params.from <= params.to &&
    differenceInCalendarDays(parseISO(params.to), parseISO(params.from)) <= 366 * 3
  ) {
    const [first, last] = [params.from, params.to].map((d) => format(parseISO(d), "MMM d, yyyy"));
    return {
      preset: "custom",
      from: params.from,
      to: params.to,
      label: `${first} – ${last}`,
      phrase: first === last ? `on ${first}` : `from ${first} to ${last}`,
      previous: daysBefore(params.from, params.to, day(today)),
    };
  }

  let from: Date;
  let to: Date;
  /** Length of the calendar period; null for the rolling 12 months. */
  let months: number | null = null;
  const chosen = RANGE_PRESETS.find((p) => p.key === params.range) ?? RANGE_PRESETS[0];
  const preset = chosen.key;

  switch (preset) {
    case "last_month": {
      const last = subMonths(today, 1);
      from = startOfMonth(last);
      to = endOfMonth(last);
      months = 1;
      break;
    }
    case "this_quarter":
      from = startOfQuarter(today);
      to = endOfQuarter(today);
      months = 3;
      break;
    case "this_year":
      from = startOfYear(today);
      to = endOfYear(today);
      months = 12;
      break;
    case "last_12_months":
      from = addDays(subMonths(today, 12), 1);
      to = today;
      break;
    default:
      from = startOfMonth(today);
      to = endOfMonth(today);
      months = 1;
  }

  return {
    preset,
    from: day(from),
    to: day(to),
    label: chosen.label,
    phrase: chosen.phrase,
    previous:
      months === null
        ? daysBefore(day(from), day(to), day(today))
        : periodBefore(from, to, today, months),
  };
}
