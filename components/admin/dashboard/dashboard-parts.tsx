import type { ReactNode } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { ArrowDownRightIcon, ArrowUpRightIcon } from "lucide-react";

import type { GapSale } from "@/lib/dashboard/data";
import { formatPeso } from "@/lib/soa/totals";
import { Card } from "@/components/ui/card";
import { formatSoaNo } from "@/lib/soa/soa-number";

/** "+12%" vs the previous period; null when there's nothing to compare. */
export function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

export function DashCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={`gap-4 p-5 sm:p-6 ${className ?? ""}`}>
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-[18px] leading-[1.2] font-semibold">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </Card>
  );
}

/** One headline number with its comparison and a plain-language footnote. */
export function KpiTile({
  label,
  value,
  previous,
  previousDates,
  note,
}: {
  label: string;
  value: number;
  /** Same figure for the previous period; omit to skip the comparison. */
  previous?: number;
  /** The dates `previous` covers: "Nov 1 – 10, 2026". */
  previousDates?: string;
  note?: React.ReactNode;
}) {
  const change = previous === undefined ? null : changePercent(value, previous);
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-heading text-[26px] leading-tight font-semibold tabular-nums">
        {formatPeso(value)}
      </span>
      {previous !== undefined ? (
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          {change === null ? (
            <>Nothing to compare with in {previousDates}</>
          ) : (
            <>
              {change >= 0 ? (
                <ArrowUpRightIcon className="size-4" aria-hidden />
              ) : (
                <ArrowDownRightIcon className="size-4" aria-hidden />
              )}
              {change >= 0 ? "Up" : "Down"} {Math.abs(change)}% vs {previousDates} (
              {formatPeso(previous)})
            </>
          )}
        </span>
      ) : null}
      {note ? <span className="text-sm text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/** A label on the left, its amount on the right. */
export function Line({ label, value }: { label: React.ReactNode; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <span className="min-w-0">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

export type BreakdownRow = {
  key: string;
  label: string;
  value: number;
  /** What to print for the value. Defaults to the value in pesos. */
  valueLabel?: string;
  detail?: string;
};

/**
 * A ranked list with a thin single-hue bar for each row's share of the
 * largest. Values are always printed, so the bar is never the only cue.
 */
export function BreakdownList({ rows, empty }: { rows: BreakdownRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-1 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="line-clamp-2 min-w-0 break-words font-medium" title={row.label}>
              {row.label}
            </span>
            <span className="shrink-0 tabular-nums">{row.valueLabel ?? formatPeso(row.value)}</span>
          </div>
          <div className="h-2 w-full rounded-full bg-muted" aria-hidden>
            <div
              className="h-2 rounded-full bg-[#257de0] dark:bg-[#338ced]"
              style={{ width: `${max > 0 ? Math.max((row.value / max) * 100, row.value > 0 ? 2 : 0) : 0}%` }}
            />
          </div>
          {row.detail ? <span className="text-muted-foreground">{row.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}

type SoaLinkRow = { id: string; soaNo: string; name: string; date: string; amount: number; extra?: string };

export function SoaLinkList({
  rows,
  empty,
  dateLabel,
  action,
  limit,
}: {
  rows: SoaLinkRow[];
  empty: string;
  dateLabel: (date: string) => string;
  /** Shown under a row, e.g. a "Send reminder" button. */
  action?: (row: SoaLinkRow) => ReactNode;
  /** Rows to show before "Show more"; omit to show them all. */
  limit?: number;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const item = (row: SoaLinkRow) => (
    <li key={row.id} className="flex flex-col gap-0.5 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <Link
          href={`/admin/soa/${row.id}`}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {formatSoaNo(row.soaNo)}
        </Link>
        <span className="tabular-nums">{formatPeso(row.amount)}</span>
      </div>
      <div className="flex items-baseline justify-between gap-3 text-muted-foreground">
        <span className="min-w-0 truncate">{row.name}</span>
        <span className="shrink-0">
          {dateLabel(row.date)}
          {row.extra ? ` · ${row.extra}` : ""}
        </span>
      </div>
      {action ? <div className="flex justify-end pt-1">{action(row)}</div> : null}
    </li>
  );
  const first = rows.slice(0, limit);
  const rest = rows.slice(first.length);
  return (
    <div className="text-sm">
      <ul className="flex flex-col divide-y divide-border">{first.map(item)}</ul>
      {rest.length > 0 ? (
        <details className="group border-t">
          <summary className="cursor-pointer py-2 text-muted-foreground">
            <span className="group-open:hidden">Show {rest.length} more</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <ul className="flex flex-col divide-y divide-border border-t">{rest.map(item)}</ul>
        </details>
      ) : null}
    </div>
  );
}

/** Links to SOAs that need fixing. */
export function GapSaleLinks({ sales }: { sales: GapSale[] }) {
  if (sales.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {sales.map((sale) => (
        <Link
          key={sale.id}
          href={`/admin/soa/${sale.id}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          {formatSoaNo(sale.soa_no)} · {sale.bill_to_name}
        </Link>
      ))}
    </span>
  );
}

export const shortDate = (iso: string) => format(parseISO(iso), "MMM d, yyyy");
