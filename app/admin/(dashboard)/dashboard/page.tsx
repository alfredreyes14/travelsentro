import type { Metadata } from "next";
import Link from "next/link";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { RANGE_PRESETS, resolveRange, trendBucket } from "@/lib/dashboard/range";
import {
  LEAD_SOURCE_LABELS,
  loadBusinessCosts,
  loadGapSales,
  loadSalesSummary,
  loadSalesTrend,
  topPackages,
} from "@/lib/dashboard/data";
import { subtractPesos } from "@/lib/dashboard/chart";
import { BUSINESS_COSTS_PATH } from "@/lib/business-costs/schema";
import { SERVICE_LABELS, toServiceKeys } from "@/lib/crm/services";
import { CLIENT_TYPE_LABELS, toClientType } from "@/lib/crm/stage";
import { formatPeso } from "@/lib/soa/totals";
import { PageHeader } from "@/components/admin/page-header";
import { ProfitChart } from "@/components/admin/dashboard/profit-chart";
import { TrendChart } from "@/components/admin/dashboard/trend-chart";
import {
  BreakdownList,
  DashCard,
  GapSaleLinks,
  KpiTile,
  Line,
  SoaLinkList,
  shortDate,
} from "@/components/admin/dashboard/dashboard-parts";
import { SendReminderButton } from "@/components/admin/payment-reminders/send-reminder-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const metadata: Metadata = {
  title: "Sales Dashboard | TravelSentro Admin",
};

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—";

const serviceLabel = (key: string) =>
  key === "unspecified"
    ? "Not set"
    : SERVICE_LABELS[toServiceKeys([key])[0] ?? "other"];

/** Null when the costs couldn't load. */
const sumCosts = (costs: Map<string, number> | null) =>
  costs && [...costs.values()].reduce((sum, c) => sum + Math.round(c * 100), 0) / 100;

const bookingsLabel = (count: number) => `${count} booking${count === 1 ? "" : "s"}`;

/**
 * Sales dashboard. Admins only: the page checks, and the report functions
 * (sales_dashboard / sales_trend) refuse anyone else on their own.
 *
 * A sale is a Confirmed SOA, counted in the month of its statement date.
 * Sales are shown without taxes. Cash collected is counted by payment date.
 */
export default async function SalesDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  await requireAdminOrRedirect();
  const range = resolveRange(await searchParams);

  const bucket = trendBucket(range.from, range.to);
  // Remounts what keeps its own state (date boxes, chart scroll) on a new range.
  const rangeKey = `${range.from}:${range.to}`;

  const supabase = await createClient();
  const [current, previous, trend, gapSales, costsByMonth, previousCostsByMonth] = await Promise.all([
    loadSalesSummary(supabase, range.from, range.to),
    loadSalesSummary(supabase, range.previous.from, range.previous.to),
    loadSalesTrend(supabase, range.from, range.to, bucket),
    loadGapSales(supabase, range.from, range.to),
    loadBusinessCosts(supabase, range.from, range.to, "month"),
    loadBusinessCosts(supabase, range.previous.from, range.previous.to, "month"),
  ]);

  const header = (
    <PageHeader
      title="Sales Dashboard"
      description={`${range.label} · ${shortDate(range.from)} – ${shortDate(range.to)}. Only confirmed SOAs count as sales.`}
    />
  );

  if (!current) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          The dashboard couldn&apos;t load. Refresh the page to try again.
        </p>
      </div>
    );
  }

  const s = current.sales;
  const prev = previous?.sales;
  // Same SOAs on both sides: the period's confirmed SOAs with costs entered.
  const businessCosts = sumCosts(costsByMonth);
  const previousCosts = sumCosts(previousCostsByMonth);
  const profit = subtractPesos(s.profit, businessCosts ?? 0);
  const margin =
    s.net_sales_with_cost > 0
      ? `${pct(profit, s.net_sales_with_cost)} margin ${range.phrase}`
      : null;
  // Owed on the period's sales. Without the trend, only the all-dates total is known.
  const allOwed = current.receivables;
  const owed = trend
    ? {
        outstanding: trend.reduce((sum, row) => sum + row.outstanding, 0),
        overdue: trend.reduce((sum, row) => sum + row.overdue, 0),
        overdue_count: trend.reduce((sum, row) => sum + row.overdueCount, 0),
      }
    : allOwed;
  const owedScope = trend
    ? `${formatPeso(allOwed.outstanding)} owed on all confirmed SOAs, any date`
    : "all confirmed SOAs, any date";
  const cancelledPaid = current.collected.cancelled;
  const gaps = current.gaps;
  const undescribed = current.undescribed;
  const hasGaps =
    gaps.confirmed_leads_without_sale_count > 0 ||
    gaps.missing_service > 0 ||
    gaps.missing_cost > 0 ||
    gaps.stale_issued > 0;

  return (
    <div className="flex flex-col gap-6">
      {header}

      {/* Filters: one row above everything they change. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Date range">
          {RANGE_PRESETS.map((preset) => (
            <Button
              key={preset.key}
              size="sm"
              variant={range.preset === preset.key ? "default" : "outline"}
              nativeButton={false}
              render={<Link href={`/admin/dashboard?range=${preset.key}`} />}
            >
              {preset.label}
            </Button>
          ))}
        </div>
        <form key={rangeKey} className="flex flex-wrap items-end gap-2" action="/admin/dashboard">
          <label className="flex flex-col gap-1 text-sm">
            From
            <Input type="date" name="from" defaultValue={range.from} required className="w-40" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            To
            <Input type="date" name="to" defaultValue={range.to} required className="w-40" />
          </label>
          <Button type="submit" size="sm" variant={range.preset === "custom" ? "default" : "outline"}>
            Apply
          </Button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label={`Net sales ${range.phrase}`}
          value={s.net_sales}
          previous={prev?.net_sales}
          note={`${s.bookings} confirmed booking${s.bookings === 1 ? "" : "s"}${s.pax > 0 ? ` · ${s.pax} pax` : ""} · excludes taxes`}
        />
        <KpiTile
          label={`Cash collected ${range.phrase}`}
          value={current.collected.confirmed}
          previous={previous?.collected.confirmed}
          note={
            cancelledPaid > 0
              ? `Payments on confirmed SOAs, by the date paid · leaves out ${formatPeso(cancelledPaid)} paid on cancelled SOAs (check for refunds owed)`
              : "Payments on confirmed SOAs, by the date paid"
          }
        />
        <KpiTile
          label={`Profit ${range.phrase}`}
          value={profit}
          previous={
            prev &&
            businessCosts !== null &&
            previousCosts !== null &&
            (prev.with_cost > 0 || previousCosts > 0)
              ? subtractPesos(prev.profit, previousCosts)
              : undefined
          }
          note={
            <>
              {businessCosts === null ? (
                "Business costs couldn't load, so they aren't taken off"
              ) : (
                <>
                  {formatPeso(s.profit)} from sales less {formatPeso(businessCosts)}{" "}
                  <Link
                    href={BUSINESS_COSTS_PATH}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    business costs
                  </Link>
                </>
              )}
              {s.bookings > 0
                ? ` · ${margin ? `${margin} · ` : ""}from ${s.with_cost} of ${s.bookings} sales with costs entered`
                : null}
            </>
          }
        />
        <KpiTile
          label={trend ? `Still owed on sales ${range.phrase}` : "Still owed by customers"}
          value={owed.outstanding}
          note={
            owed.overdue > 0
              ? `${formatPeso(owed.overdue)} overdue on ${owed.overdue_count} SOA${owed.overdue_count === 1 ? "" : "s"} · ${owedScope}`
              : `Nothing overdue · ${owedScope}`
          }
        />
      </div>

      <DashCard title={`Sales and cash collected ${range.phrase}`} description={`Per ${bucket}.`}>
        <TrendChart key={rangeKey} rows={trend} bucket={bucket} phrase={range.phrase} />
      </DashCard>

      <DashCard
        title={`Profit ${range.phrase}`}
        description={`Sales less SOA costs and business costs. ${
          bucket === "month"
            ? "Bars and profit are per month."
            : `Bars are per ${bucket}; the line adds up profit from ${shortDate(range.from)}.`
        }`}
      >
        <ProfitChart key={rangeKey} rows={trend} bucket={bucket} phrase={range.phrase} />
      </DashCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <DashCard title="By service" description="Net sales; profit where costs are entered, before business costs.">
          <BreakdownList
            empty="No confirmed sales in this period."
            rows={current.by_service.map((row) => ({
              key: row.key,
              label: serviceLabel(row.key),
              value: row.net_sales,
              detail: `${row.bookings} booking${row.bookings === 1 ? "" : "s"}${
                row.with_cost > 0 ? ` · profit ${formatPeso(row.profit)} (${row.with_cost} costed)` : ""
              }`,
            }))}
          />
        </DashCard>

        <DashCard title="By lead source" description="Where the customer first came from.">
          <BreakdownList
            empty="No confirmed sales in this period."
            rows={current.by_source.map((row) => ({
              key: row.key,
              label: LEAD_SOURCE_LABELS[row.key] ?? row.key,
              value: row.net_sales,
              detail: `${row.bookings} booking${row.bookings === 1 ? "" : "s"}`,
            }))}
          />
        </DashCard>

        <DashCard
          title="What was sold"
          description="Top 10. Named by package, or by the SOA's description if it has no package."
        >
          <Tabs defaultValue="net_sales" className="gap-4">
            <TabsList aria-label="Rank by">
              <TabsTrigger value="net_sales" className="px-3">
                Amount
              </TabsTrigger>
              <TabsTrigger value="bookings" className="px-3">
                Bookings
              </TabsTrigger>
            </TabsList>
            {(["net_sales", "bookings"] as const).map((by) => (
              <TabsContent key={by} value={by}>
                <BreakdownList
                  empty={
                    undescribed && undescribed.count > 0
                      ? "No sales with a package or description in this period."
                      : "No confirmed sales in this period."
                  }
                  rows={topPackages(current.by_package, by).map((row) => {
                    const amount = formatPeso(row.net_sales);
                    const bookings = bookingsLabel(row.bookings);
                    return {
                      key: `${row.kind ?? "item"}:${row.label}`,
                      label: row.kind === "service" ? serviceLabel(row.label) : row.label,
                      value: row[by],
                      valueLabel: by === "bookings" ? bookings : amount,
                      detail: by === "bookings" ? amount : bookings,
                    };
                  })}
                />
              </TabsContent>
            ))}
          </Tabs>
          {undescribed && undescribed.count > 0 ? (
            <div className="flex flex-col gap-1 border-t pt-4 text-sm">
              <span>
                <span className="font-semibold">{undescribed.count}</span> sale
                {undescribed.count === 1 ? "" : "s"} ({formatPeso(undescribed.net_sales)}) not shown
                above: no package or description. Open the SOA
                to add a description.
              </span>
              <GapSaleLinks sales={undescribed.sales} />
            </div>
          ) : null}
        </DashCard>

        <DashCard title="By staff" description="Who created the SOA.">
          <BreakdownList
            empty="No confirmed sales in this period."
            rows={current.by_staff.map((row) => ({
              key: row.label,
              label: row.label,
              value: row.net_sales,
              detail: `${row.bookings} booking${row.bookings === 1 ? "" : "s"}`,
            }))}
          />
        </DashCard>

        <DashCard title="By client type">
          <BreakdownList
            empty="No confirmed sales in this period."
            rows={current.by_client_type.map((row) => ({
              key: row.key,
              label: row.key === "none" ? "No CRM contact" : CLIENT_TYPE_LABELS[toClientType(row.key)],
              value: row.net_sales,
              detail: `${row.bookings} booking${row.bookings === 1 ? "" : "s"}`,
            }))}
          />
        </DashCard>

        <DashCard
          title="Conversion"
          description="Leads who came in or booked in this period, and quotes made in it. Booked means they have a confirmed SOA, whatever its date."
        >
          {current.lead_conversion.length === 0 ? (
            <p className="text-sm text-muted-foreground">No leads came in or booked in this period.</p>
          ) : (
            <table className="w-full text-sm tabular-nums">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 text-left font-medium">Source</th>
                  <th className="py-1 text-right font-medium">Leads</th>
                  <th className="py-1 text-right font-medium">Booked</th>
                  <th className="py-1 text-right font-medium">Rate</th>
                </tr>
              </thead>
              <tbody>
                {current.lead_conversion.map((row) => (
                  <tr key={row.key} className="border-t">
                    <td className="py-1">{LEAD_SOURCE_LABELS[row.key] ?? row.key}</td>
                    <td className="text-right">{row.leads}</td>
                    <td className="text-right">{row.converted}</td>
                    <td className="text-right">{pct(row.converted, row.leads)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Line
            label={`Quotes → confirmed SOAs (${current.quotes.converted} of ${current.quotes.created})`}
            value={pct(current.quotes.converted, current.quotes.created)}
          />
        </DashCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <DashCard title="Overdue" description="Confirmed SOAs past their next due date.">
          <SoaLinkList
            empty="Nothing overdue."
            dateLabel={(d) => `due ${shortDate(d)}`}
            action={(row) => <SendReminderButton soaId={row.id} soaNo={row.soaNo} />}
            rows={current.overdue.map((row) => ({
              id: row.id,
              soaNo: row.soa_no,
              name: row.bill_to_name,
              date: row.next_due_date,
              amount: row.balance,
            }))}
          />
        </DashCard>
        <DashCard title="Due in the next 14 days">
          <SoaLinkList
            empty="No payments due in the next 14 days."
            dateLabel={(d) => `due ${shortDate(d)}`}
            action={(row) => <SendReminderButton soaId={row.id} soaNo={row.soaNo} />}
            rows={current.due_soon.map((row) => ({
              id: row.id,
              soaNo: row.soa_no,
              name: row.bill_to_name,
              date: row.next_due_date,
              amount: row.balance,
            }))}
          />
        </DashCard>
        <DashCard title="Departing in the next 30 days" description="Amount shown is the balance still owed.">
          <SoaLinkList
            empty="No departures in the next 30 days (or no travel dates entered)."
            dateLabel={(d) => `departs ${shortDate(d)}`}
            rows={current.departures.map((row) => ({
              id: row.id,
              soaNo: row.soa_no,
              name: row.bill_to_name,
              date: row.travel_start,
              amount: row.balance,
              extra: row.pax ? `${row.pax} pax` : undefined,
            }))}
          />
        </DashCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <DashCard title="Not yet sales" description="SOAs dated in this period that aren't confirmed.">
          <div className="flex flex-col gap-1.5">
            <Line
              label={`Issued, waiting on the client (${current.pipeline.issued_count})`}
              value={formatPeso(current.pipeline.issued_total)}
            />
            <Line
              label={`Cancelled (${current.pipeline.cancelled_count})`}
              value={formatPeso(current.pipeline.cancelled_total)}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            nativeButton={false}
            render={<Link href="/admin/soa" />}
          >
            Open Statements
          </Button>
        </DashCard>

        <DashCard
          title="Data to fix"
          description="These make the numbers above incomplete."
        >
          {!hasGaps ? (
            <p className="text-sm text-muted-foreground">Nothing to fix.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {gaps.confirmed_leads_without_sale_count > 0 ? (
                <li className="flex flex-col gap-1">
                  <span>
                    <span className="font-semibold">{gaps.confirmed_leads_without_sale_count}</span>{" "}
                    lead{gaps.confirmed_leads_without_sale_count === 1 ? " is" : "s are"} at a
                    confirmed/won stage with no confirmed SOA. Their sales aren&apos;t counted.
                  </span>
                  <span className="flex flex-wrap gap-x-3 gap-y-1">
                    {gaps.confirmed_leads_without_sale.map((lead) => (
                      <Link
                        key={lead.id}
                        href={`/admin/crm/${lead.id}`}
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        {lead.name}
                      </Link>
                    ))}
                  </span>
                </li>
              ) : null}
              {gaps.missing_cost > 0 ? (
                <li className="flex flex-col gap-1">
                  <span>
                    <span className="font-semibold">{gaps.missing_cost}</span> sale
                    {gaps.missing_cost === 1 ? " has" : "s have"} no costs entered (left out of profit).
                  </span>
                  <GapSaleLinks sales={gapSales.missingCost} />
                </li>
              ) : null}
              {gaps.missing_service > 0 ? (
                <li className="flex flex-col gap-1">
                  <span>
                    <span className="font-semibold">{gaps.missing_service}</span> sale
                    {gaps.missing_service === 1 ? " has" : "s have"} no service set (shown as
                    &ldquo;Not set&rdquo;).
                  </span>
                  <GapSaleLinks sales={gapSales.missingService} />
                </li>
              ) : null}
              {gaps.stale_issued > 0 ? (
                <li className="flex flex-col gap-1">
                  <span>
                    <span className="font-semibold">{gaps.stale_issued}</span> SOA
                    {gaps.stale_issued === 1 ? " has" : "s have"} been Issued for over 30 days.
                    Confirm or cancel {gaps.stale_issued === 1 ? "it" : "them"}.
                  </span>
                  <GapSaleLinks sales={gapSales.staleIssued} />
                </li>
              ) : null}
            </ul>
          )}
        </DashCard>
      </div>
    </div>
  );
}
