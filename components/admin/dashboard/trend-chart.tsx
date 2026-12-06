import { format, parseISO } from "date-fns";

import type { TrendRow } from "@/lib/dashboard/data";
import { formatPeso } from "@/lib/soa/totals";

/** Short peso label for the axis: ₱1.2M, ₱850K, ₱900. */
function compactPeso(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${sign}₱${Math.round(abs / 1_000)}K`;
  return `${sign}₱${Math.round(abs)}`;
}

/** 1, 2, 2.5, 5 x 10^n steps, so gridlines land on round numbers. */
function niceMax(value: number): { max: number; step: number } {
  if (value <= 0) return { max: 1000, step: 250 };
  const rough = value / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  return { max: Math.ceil(value / step) * step, step };
}

const W = 720;
const H = 260;
const PAD = { top: 16, right: 8, bottom: 28, left: 56 };

/**
 * Net sales vs cash collected per month: grouped bars on one peso axis.
 * Each bar has a hover tooltip; the table below is the accessible view.
 * Colors: reference categorical slots 1-2, validated in both modes.
 */
export function TrendChart({ rows }: { rows: TrendRow[] }) {
  const peak = Math.max(0, ...rows.flatMap((r) => [r.netSales, r.collected]));
  const { max, step } = niceMax(peak);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / Math.max(rows.length, 1);
  const barW = Math.min(18, (band - 10) / 2);
  const y = (v: number) => PAD.top + plotH - (Math.max(v, 0) / max) * plotH;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4 text-sm" aria-hidden>
        <span className="flex items-center gap-2">
          <span className="size-3 rounded-[3px] bg-[#257de0] dark:bg-[#338ced]" />
          Net sales (confirmed SOAs, by statement date)
        </span>
        <span className="flex items-center gap-2">
          <span className="size-3 rounded-[3px] bg-[#f47230] dark:bg-[#e76624]" />
          Cash collected (by payment date)
        </span>
      </div>
      {/* Scrolls sideways on phones instead of shrinking the text. */}
      <div className="-mx-1 overflow-x-auto px-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full min-w-[560px]"
        role="img"
        aria-label="Net sales and cash collected per month for the last 12 months. The table below has the numbers."
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className="stroke-border"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {compactPeso(t)}
            </text>
          </g>
        ))}
        {rows.map((row, i) => {
          const cx = PAD.left + band * i + band / 2;
          const month = format(parseISO(row.month), "MMM yyyy");
          const bars = [
            { value: row.netSales, x: cx - barW - 1, label: "Net sales", cls: "fill-[#257de0] dark:fill-[#338ced]" },
            { value: row.collected, x: cx + 1, label: "Cash collected", cls: "fill-[#f47230] dark:fill-[#e76624]" },
          ];
          return (
            <g key={row.month}>
              {bars.map((bar) => {
                const top = y(bar.value);
                const h = PAD.top + plotH - top;
                return (
                  <g key={bar.label}>
                    {h > 0 ? (
                      <path
                        className={bar.cls}
                        d={
                          h > 4
                            ? `M${bar.x},${top + h} V${top + 4} q0,-4 4,-4 h${barW - 8} q4,0 4,4 V${top + h} Z`
                            : `M${bar.x},${top + h} V${top} h${barW} V${top + h} Z`
                        }
                      />
                    ) : null}
                    {/* Hit target taller than the bar, with a native tooltip. */}
                    <rect x={bar.x - 1} y={PAD.top} width={barW + 2} height={plotH} fill="transparent">
                      <title>{`${month} · ${bar.label}: ${formatPeso(bar.value)}`}</title>
                    </rect>
                  </g>
                );
              })}
              <text
                x={cx}
                y={H - 8}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px]"
              >
                {format(parseISO(row.month), rows.length > 8 ? "MMM" : "MMM yy")}
              </text>
            </g>
          );
        })}
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={PAD.top + plotH}
          y2={PAD.top + plotH}
          className="stroke-muted-foreground"
          strokeWidth={1}
        />
      </svg>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[480px] text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Month</th>
                <th className="py-1 font-medium">Bookings</th>
                <th className="py-1 font-medium">Net sales</th>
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
            *Profit counts only SOAs with costs entered (shown as costed/total when some are
            missing).
          </p>
        </div>
      </details>
    </figure>
  );
}
