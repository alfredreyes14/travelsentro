"use client";

import { useEffect, useRef, useState } from "react";

import { compactPeso, lineSegments, niceScale, profitLabel } from "@/lib/dashboard/chart";
import { formatPeso } from "@/lib/soa/totals";

export type ChartSeries = {
  label: string;
  /** Legend text when it needs more words than the tooltip. */
  legend?: string;
  type: "bar" | "line";
  /** Fill, stroke and background classes of the series color, light and dark. */
  fill: string;
  stroke: string;
  bg: string;
  /** One per point; null when there is nothing to plot (never drawn as ₱0). */
  values: Array<number | null>;
};

/** A result printed above each point's bars, like a month's profit. */
export type ChartResult = {
  label: string;
  legend: string;
  /** One per point; null prints nothing. */
  values: Array<number | null>;
};

/** Gain or loss. The sign is always printed too, so color is never the only cue. */
const resultFill = (value: number) =>
  value > 0
    ? "fill-[#006c10] dark:fill-[#0aac23]"
    : value < 0
      ? "fill-[#c02526] dark:fill-[#eb6263]"
      : "fill-muted-foreground";
const resultText = (value: number) =>
  value > 0
    ? "text-[#006c10] dark:text-[#0aac23]"
    : value < 0
      ? "text-[#c02526] dark:text-[#eb6263]"
      : "";

const H = 260;
const AXIS_W = 60;
const PAD = { top: 16, bottom: 28 };
const PLOT_H = H - PAD.top - PAD.bottom;
/** Below this the plot scrolls sideways instead of squeezing together. */
const MIN_PLOT_W = 520;
/** Narrowest day, week or month that still fits its bars and a tap. */
const MIN_BAND = 24;
/** Narrowest one that also fits a result above its bars, like "+₱999.9K". */
const MIN_RESULT_BAND = 64;
/** Room for one axis label, like "Dec 24". */
const TICK_W = 44;
const MAX_BAR_W = 24;
const TIP_GAP = 14;

/** A column from the zero line up, with a rounded top. */
function barPath(x: number, w: number, top: number, zero: number): string {
  const r = Math.min(4, zero - top, w / 2);
  return `M${x},${zero} V${top + r} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} V${zero} Z`;
}

/**
 * The shared chart over days, weeks or months: bars side by side and lines on one axis (pesos or counts),
 * with a tooltip for the one under the pointer. A tap or the arrow keys
 * work too. The axis stays put while the plot scrolls on phones, and the
 * tooltip sits outside the scrolling part so it is never cut off.
 */
export function PeriodChart({
  points,
  latest,
  series,
  result,
  notes,
  label,
  unit = "peso",
}: {
  /** `tick` goes under the axis, `name` in the tooltip. */
  points: Array<{ key: string; tick: string; name: string }>;
  /** Index of the point that has today, or the last one. Phones start there. */
  latest: number;
  series: ChartSeries[];
  result?: ChartResult;
  /** Short text per point (a line break starts a new line), shown under the values in the tooltip; "" for none. */
  notes: string[];
  label: string;
  /** "count" for whole numbers of things, like bookings. */
  unit?: "peso" | "count";
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(660);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [tipW, setTipW] = useState(200);
  const [active, setActive] = useState<number | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);

  const count = points.length;
  const minPlotW = Math.max(MIN_PLOT_W, count * (result ? MIN_RESULT_BAND : MIN_BAND));

  // Draw at the real width, so text and bars keep their size at any width.
  // On phones, start at the latest point.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let first = true;
    const observer = new ResizeObserver(() => {
      setViewW(scroller.clientWidth);
      if (first) {
        const plotW = Math.max(scroller.clientWidth, minPlotW);
        scroller.scrollLeft = (plotW / Math.max(count, 1)) * (latest + 1) - scroller.clientWidth;
      }
      first = false;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [count, latest, minPlotW]);

  // While a tooltip is open: measure it, and close it on a tap elsewhere.
  useEffect(() => {
    const tip = tipRef.current;
    if (active === null || !tip) return;
    const observer = new ResizeObserver(() => setTipW(tip.offsetWidth));
    observer.observe(tip);
    const closeOutside = (event: PointerEvent) => {
      if (!frameRef.current?.contains(event.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [active]);

  const plotW = Math.max(viewW, minPlotW);
  const band = plotW / Math.max(count, 1);
  const tickEvery = Math.ceil(TICK_W / band);
  const { min, max, ticks } = niceScale(
    series.flatMap((s) => s.values.filter((v): v is number => v !== null)),
    unit === "count"
  );
  const y = (value: number) => PAD.top + ((max - value) / (max - min)) * PLOT_H;
  const center = (i: number) => band * i + band / 2;
  const zero = y(0);

  const bars = series.filter((s) => s.type === "bar");
  const lines = series.filter((s) => s.type === "line");
  const barW = Math.min(MAX_BAR_W, (band - 10) / Math.max(bars.length, 1) - 2);
  const barX = (i: number, n: number) =>
    center(i) - (bars.length * (barW + 2) - 2) / 2 + n * (barW + 2);

  const indexAt = (clientX: number, plot: Element) => {
    const i = Math.floor((clientX - plot.getBoundingClientRect().left) / band);
    return Math.min(count - 1, Math.max(0, i));
  };

  const moveTo = (i: number) => {
    setByKeyboard(true);
    setActive(i);
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (band * i < scroller.scrollLeft) scroller.scrollLeft = band * i;
    else if (band * (i + 1) > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = band * (i + 1) - scroller.clientWidth;
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const from = active ?? count;
    const target: Record<string, number> = {
      ArrowLeft: Math.max(0, from - 1),
      ArrowRight: Math.min(count - 1, from + 1),
      Home: 0,
      End: count - 1,
    };
    if (event.key === "Escape") setActive(null);
    else if (event.key in target) {
      event.preventDefault();
      moveTo(target[event.key]);
    }
  };

  // Beside the point when there is room, else above the plot (phones).
  const x = active === null ? 0 : center(active) - scrollLeft;
  const inView = active !== null && x >= 0 && x <= viewW;
  const beside =
    x + band / 2 + TIP_GAP + tipW <= viewW
      ? AXIS_W + x + band / 2 + TIP_GAP
      : x - band / 2 - TIP_GAP - tipW >= 0
        ? AXIS_W + x - band / 2 - TIP_GAP - tipW
        : null;
  const tipStyle: React.CSSProperties =
    beside !== null
      ? { left: beside, top: PAD.top }
      : {
          left: Math.min(Math.max(AXIS_W + x - tipW / 2, 0), Math.max(AXIS_W + viewW - tipW, 0)),
          bottom: H - PAD.top + 4,
        };

  const amount = (value: number | null) => 
    value === null ? "—" : unit === "count" ? value.toLocaleString("en-US") : formatPeso(value);

  return (
    <div className="flex flex-col gap-3">
      {/* A single series is named by the card title. */}
      {series.length > 1 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-hidden>
          {series.map((s) => (
            <span key={s.label} className="flex items-center gap-2">
              <span
                className={`shrink-0 ${s.type === "bar" ? "size-3 rounded-[3px]" : "h-0.5 w-4 rounded-full"} ${s.bg}`}
              />
              {s.legend ?? s.label}
            </span>
          ))}
          {result ? (
            <span className="flex items-center gap-2">
              <span className="font-semibold">
                <span className={resultText(1)}>+₱</span> / <span className={resultText(-1)}>-₱</span>
              </span>
              {result.legend}
            </span>
          ) : null}
        </div>
      ) : null}

      <div ref={frameRef} className="relative flex" data-slot="period-chart">
        <svg width={AXIS_W} height={H} className="shrink-0" aria-hidden>
          {ticks.map((t) => (
            <text
              key={t}
              x={AXIS_W - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {unit === "count" ? t.toLocaleString("en-US") : compactPeso(t)}
            </text>
          ))}
        </svg>

        <div
          ref={scrollRef}
          className="min-w-0 flex-1 overflow-x-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          tabIndex={0}
          role="group"
          aria-label={label}
          onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible") && count > 0) moveTo(latest);
          }}
          onBlur={() => setActive(null)}
        >
          <svg
            width={plotW}
            height={H}
            className="block"
            aria-hidden
            // Touch waits for the tap, so scrolling past doesn't open it.
            onPointerMove={(event) => {
              if (event.pointerType === "touch") return;
              setByKeyboard(false);
              setActive(indexAt(event.clientX, event.currentTarget));
            }}
            onPointerLeave={(event) => {
              if (event.pointerType !== "touch") setActive(null);
            }}
            onClick={(event) => {
              setByKeyboard(false);
              setActive(indexAt(event.clientX, event.currentTarget));
            }}
          >
            {/* Makes the empty parts of the plot react to the pointer too. */}
            <rect width={plotW} height={H} fill="transparent" />
            {active !== null ? (
              <rect
                data-slot="point-highlight"
                x={band * active}
                y={PAD.top}
                width={band}
                height={PLOT_H}
                className="fill-muted"
              />
            ) : null}
            {ticks.map((t) => (
              <line key={t} x1={0} x2={plotW} y1={y(t)} y2={y(t)} className="stroke-border" />
            ))}
            {active !== null ? (
              <line
                x1={center(active)}
                x2={center(active)}
                y1={PAD.top}
                y2={PAD.top + PLOT_H}
                className="stroke-muted-foreground"
              />
            ) : null}
            {bars.map((s, n) =>
              s.values.map((value, i) =>
                value !== null && value > 0 ? (
                  <path
                    key={`${s.label}-${points[i].key}`}
                    className={s.fill}
                    d={barPath(barX(i, n), barW, y(value), zero)}
                  />
                ) : null
              )
            )}
            <line x1={0} x2={plotW} y1={zero} y2={zero} className="stroke-muted-foreground" />
            {result?.values.map((value, i) =>
              value !== null ? (
                <text
                  key={points[i].key}
                  x={center(i)}
                  y={y(Math.max(0, ...bars.map((s) => s.values[i] ?? 0))) - 6}
                  textAnchor="middle"
                  className={`text-[12px] font-semibold tabular-nums ${resultFill(value)}`}
                >
                  {profitLabel(value)}
                </text>
              ) : null
            )}
            {lines.map((s) => (
              <g key={s.label}>
                {lineSegments(s.values).map((points) => {
                  const d = points
                    .map(([i, v], n) => `${n ? "L" : "M"}${center(i)},${y(v)}`)
                    .join(" ");
                  return (
                    <g key={points[0][0]} fill="none" strokeLinejoin="round" strokeLinecap="round">
                      {/* Surface-colored edge, so the line stands out where it crosses a bar. */}
                      <path d={d} className="stroke-card" strokeWidth={5} />
                      <path d={d} className={s.stroke} strokeWidth={2} />
                    </g>
                  );
                })}
                {s.values.map((value, i) =>
                  value !== null ? (
                    <circle
                      key={points[i].key}
                      cx={center(i)}
                      cy={y(value)}
                      r={i === active ? 6 : 5}
                      className={`${s.fill} stroke-card`}
                      strokeWidth={2}
                    />
                  ) : null
                )}
              </g>
            ))}
            {points.map((point, i) =>
              i % tickEvery === 0 ? (
                <text
                  key={point.key}
                  // Kept inside the plot at both ends, where it would be cut off.
                  x={Math.min(Math.max(center(i), TICK_W / 2), plotW - TICK_W / 2)}
                  y={H - 8}
                  textAnchor="middle"
                  className={`text-[11px] ${i === active ? "fill-foreground font-medium" : "fill-muted-foreground"}`}
                >
                  {point.tick}
                </text>
              ) : null
            )}
          </svg>
        </div>

        {active !== null && inView ? (
          <div
            ref={tipRef}
            data-slot="chart-tooltip"
            aria-hidden
            style={tipStyle}
            className="pointer-events-none absolute z-10 flex w-max max-w-full flex-col gap-1 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md"
          >
            <span className="text-muted-foreground">{points[active].name}</span>
            {series.map((s) => (
              <span key={s.label} className="flex items-center gap-2">
                <span className={`h-0.5 w-3 shrink-0 rounded-full ${s.bg}`} />
                <span className="text-muted-foreground">{s.label}</span>
                <span className="ml-auto pl-3 font-semibold tabular-nums">
                  {amount(s.values[active])}
                </span>
              </span>
            ))}
            {result ? (
              <span className="flex items-center gap-2 border-t pt-1">
                <span className="text-muted-foreground">{result.label}</span>
                <span
                  className={`ml-auto pl-3 font-semibold tabular-nums ${resultText(result.values[active] ?? 0)}`}
                >
                  {amount(result.values[active])}
                </span>
              </span>
            ) : null}
            {notes[active] ? (
              <span className="text-xs whitespace-pre-line text-muted-foreground">{notes[active]}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Reads the point out when it was reached with the keyboard. */}
      <span className="sr-only" aria-live="polite">
        {byKeyboard && active !== null
          ? `${points[active].name}: ${[...series, ...(result ? [result] : [])]
              .map((s) => `${s.label} ${s.values[active] === null ? "none" : amount(s.values[active])}`)
              .join(", ")}. ${notes[active]}`
          : ""}
      </span>
    </div>
  );
}
