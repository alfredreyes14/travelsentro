import type { Metadata } from "next";
import Link from "next/link";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { RANGE_PRESETS, resolveRange } from "@/lib/dashboard/range";
import { LEAD_SOURCE_LABELS, loadSalesSummary, loadSalesTrend } from "@/lib/dashboard/data";
import { SERVICE_LABELS, toServiceKeys } from "@/lib/crm/services";
import { CLIENT_TYPE_LABELS, toClientType } from "@/lib/crm/stage";
import { formatPeso } from "@/lib/soa/totals";
import { PageHeader } from "@/components/admin/page-header";
import { TrendChart } from "@/components/admin/dashboard/trend-chart";
import {
  BreakdownList,
  DashCard,
  KpiTile,
  Line,
  SoaLinkList,
  shortDate,
} from "@/components/admin/dashboard/dashboard-parts";
import { SendReminderButton } from "@/components/admin/payment-reminders/send-reminder-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = {
  title: "Sales Dashboard | TravelSentro Admin",
};

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—";

const serviceLabel = (key: string) =>
  key === "unspecified"
    ? "Not set"
    : SERVICE_LABELS[toServiceKeys([key])[0] ?? "other"];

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

  const supabase = await createClient();
  const [current, previous, trend] = await Promise.all([
    loadSalesSummary(supabase, range.from, range.to),
    loadSalesSummary(supabase, range.previous.from, range.previous.to),
    loadSalesTrend(supabase, 12),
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
  const margin = s.net_sales_with_cost > 0 ? pct(s.profit, s.net_sales_with_cost) : null;
  const gaps = current.gaps;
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
        <form className="flex flex-wrap items-end gap-2" action="/admin/dashboard">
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
          label="Net sales"
          value={s.net_sales}
          previous={prev?.net_sales}
          note={`${s.bookings} confirmed booking${s.bookings === 1 ? "" : "s"}${s.pax > 0 ? ` · ${s.pax} pax` : ""} · excludes taxes`}
        />
        <KpiTile
          label="Cash collected"
          value={current.collected.confirmed}
          previous={previous?.collected.confirmed}
          note="Payments on confirmed SOAs, by the date paid"
        />
        <KpiTile
          label="Profit"
          value={s.profit}
          previous={prev && prev.with_cost > 0 ? prev.profit : undefined}
          note={
            s.with_cost === 0
              ? "No costs entered yet for these sales"
              : `${margin} margin · from ${s.with_cost} of ${s.bookings} sales with costs entered`
          }
        />
        <KpiTile
          label="Still owed by customers"
          value={current.receivables.outstanding}
          note={
            current.receivables.overdue > 0
              ? `${formatPeso(current.receivables.overdue)} overdue on ${current.receivables.overdue_count} SOA${current.receivables.overdue_count === 1 ? "" : "s"} · all confirmed SOAs, today`
              : "Nothing overdue · all confirmed SOAs, today"
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <DashCard title="Last 12 months">
          <TrendChart rows={trend} />
        </DashCard>

        <DashCard
          title="How the numbers add up"
          description="Confirmed SOAs dated in this period."
        >
          <div className="flex flex-col gap-1.5">
            <Line label="Billed before discounts" value={formatPeso(s.subtotal)} />
            <Line label="Less: discounts & vouchers" value={formatPeso(-s.discounts)} />
            <Line label="Net sales" value={formatPeso(s.net_sales)} strong />
            <Line label="Add: taxes billed" value={formatPeso(s.taxes)} />
            <Line label="Total billed to customers" value={formatPeso(s.gross_total)} strong />
          </div>
          <div className="flex flex-col gap-1.5">
            <Line
              label={`Net sales with costs entered (${s.with_cost} of ${s.bookings})`}
              value={formatPeso(s.net_sales_with_cost)}
            />
            <Line label="Less: costs" value={formatPeso(-s.costs)} />
            <Line label="Profit" value={formatPeso(s.profit)} strong />
            {s.with_cost < s.bookings ? (
              <p className="text-sm text-muted-foreground">
                {s.bookings - s.with_cost} sale{s.bookings - s.with_cost === 1 ? "" : "s"} without
                costs {s.bookings - s.with_cost === 1 ? "is" : "are"} left out of profit, not
                counted as ₱0 cost.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Line label="Collected on confirmed SOAs" value={formatPeso(current.collected.confirmed)} />
            <Line
              label="Collected on not-yet-confirmed SOAs"
              value={formatPeso(current.collected.unconfirmed)}
              muted
            />
            <Line
              label="Collected on cancelled SOAs"
              value={formatPeso(current.collected.cancelled)}
              muted
            />
            {current.receivables.overpaid > 0 ? (
              <Line
                label="Customer credit (overpaid, confirmed SOAs)"
                value={formatPeso(current.receivables.overpaid)}
                muted
              />
            ) : null}
            <p className="text-sm text-muted-foreground">
              Only the first line counts as cash collected. Check cancelled-SOA payments for
              refunds owed.
            </p>
          </div>
        </DashCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <DashCard title="By service" description="Net sales; profit where costs are entered.">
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

        <DashCard title="By package" description="Top 10 by net sales.">
          <BreakdownList
            empty="No confirmed sales in this period."
            rows={current.by_package.map((row) => ({
              key: row.label,
              label: row.label,
              value: row.net_sales,
              detail: `${row.bookings} booking${row.bookings === 1 ? "" : "s"}${row.pax > 0 ? ` · ${row.pax} pax` : ""}`,
            }))}
          />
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
          description="New leads and quotes made in this period that have a confirmed SOA (any date)."
        >
          {current.lead_conversion.length === 0 ? (
            <p className="text-sm text-muted-foreground">No new leads in this period.</p>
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
                <li>
                  <span className="font-semibold">{gaps.missing_cost}</span> sale
                  {gaps.missing_cost === 1 ? " has" : "s have"} no costs entered (left out of profit).
                </li>
              ) : null}
              {gaps.missing_service > 0 ? (
                <li>
                  <span className="font-semibold">{gaps.missing_service}</span> sale
                  {gaps.missing_service === 1 ? " has" : "s have"} no service set (shown as
                  &ldquo;Not set&rdquo;).
                </li>
              ) : null}
              {gaps.stale_issued > 0 ? (
                <li>
                  <span className="font-semibold">{gaps.stale_issued}</span> SOA
                  {gaps.stale_issued === 1 ? " has" : "s have"} been Issued for over 30 days.
                  Confirm or cancel {gaps.stale_issued === 1 ? "it" : "them"}.
                </li>
              ) : null}
            </ul>
          )}
        </DashCard>
      </div>
    </div>
  );
}
