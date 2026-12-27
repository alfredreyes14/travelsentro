import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";
import { manilaToday } from "@/lib/events/event-dates";
import type { TrendBucket } from "@/lib/dashboard/range";
import { logError } from "@/lib/log";
import { addDays } from "@/lib/payment-reminders/schedule";

/** What sales_dashboard() returns (latest: supabase/migrations/*_soa_service_other_text.sql). */
export type SalesSummary = {
  sales: {
    bookings: number;
    pax: number;
    subtotal: number;
    discounts: number;
    net_sales: number;
    taxes: number;
    gross_total: number;
    with_cost: number;
    net_sales_with_cost: number;
    costs: number;
    profit: number;
  };
  collected: { confirmed: number; unconfirmed: number; cancelled: number };
  receivables: { outstanding: number; overdue: number; overdue_count: number; overpaid: number };
  pipeline: {
    issued_count: number;
    issued_total: number;
    cancelled_count: number;
    cancelled_total: number;
  };
  by_service: Array<{ key: string; bookings: number; net_sales: number; with_cost: number; profit: number }>;
  by_client_type: Array<{ key: string; bookings: number; net_sales: number }>;
  /**
   * kind 'item': label is the service, or what was typed for "Other", as
   * typed (show it with toServiceTitle()). Any other kind means the database
   * doesn't have the newer function yet: 'service' has a service key as its
   * label, the rest are ready to show. Holds the top 10 by net sales and the
   * top 10 by bookings together, so sort and cut it to 10 with topPackages().
   */
  by_package: Array<{
    kind?: "item" | "package" | "service";
    label: string;
    bookings: number;
    pax: number;
    net_sales: number;
  }>;
  /**
   * Sales with no service, left out of by_package. sales lists up to 20.
   * Missing when the database doesn't have the newer function.
   */
  undescribed?: { count: number; net_sales: number; sales: GapSale[] };
  by_staff: Array<{ label: string; bookings: number; net_sales: number }>;
  by_source: Array<{ key: string; bookings: number; net_sales: number }>;
  lead_conversion: Array<{ key: string; leads: number; converted: number }>;
  quotes: { created: number; converted: number };
  due_soon: DueRow[];
  overdue: DueRow[];
  departures: Array<{
    id: string;
    soa_no: string;
    bill_to_name: string;
    travel_start: string;
    travel_end: string | null;
    pax: number | null;
    balance: number;
  }>;
  gaps: {
    confirmed_leads_without_sale: Array<{ id: string; name: string; stage: string }>;
    confirmed_leads_without_sale_count: number;
    missing_service: number;
    missing_cost: number;
    stale_issued: number;
  };
};

export type DueRow = {
  id: string;
  soa_no: string;
  bill_to_name: string;
  next_due_date: string;
  balance: number;
};

/** One day, week or month of the chosen range, cut to the range's dates. */
export type TrendRow = {
  start: string;
  end: string;
  /** Starts after today. */
  future: boolean;
  bookings: number;
  netSales: number;
  withCost: number;
  /** Costs of the SOAs with costs entered. */
  costs: number;
  /** Of the SOAs with costs entered, before business costs. */
  profit: number;
  /** Rent, permits and the like dated in this row; null when they couldn't load. */
  businessCosts: number | null;
  collected: number;
  /** Still owed today on this row's sales. */
  outstanding: number;
  overdue: number;
  overdueCount: number;
};

/** The top 10 of by_package by one measure; the other one breaks ties. */
export function topPackages(rows: SalesSummary["by_package"], by: "net_sales" | "bookings") {
  const other = by === "net_sales" ? "bookings" : "net_sales";
  return [...rows].sort((a, b) => b[by] - a[by] || b[other] - a[other]).slice(0, 10);
}

/** Admin-only (the function itself checks). Null when it fails. */
export async function loadSalesSummary(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string
): Promise<SalesSummary | null> {
  const { data, error } = await supabase.rpc("sales_dashboard", { p_from: from, p_to: to });
  if (error || !data) {
    logError("sales_dashboard failed", error);
    return null;
  }
  // jsonb numbers arrive as JSON numbers.
  return data as unknown as SalesSummary;
}

/** An SOA the dashboard links to so it can be fixed. */
export type GapSale = { id: string; soa_no: string; bill_to_name: string };

export type GapSales = {
  missingCost: GapSale[];
  missingService: GapSale[];
  staleIssued: GapSale[];
};

/** Same cap as the leads list sales_dashboard() returns. */
const GAP_LIST_LIMIT = 20;

/**
 * The SOAs behind the counts in SalesSummary.gaps, with the same rules as
 * sales_dashboard(). A list is empty when its query fails; the count from
 * the summary still shows.
 */
export async function loadGapSales(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string
): Promise<GapSales> {
  const staleBefore = addDays(manilaToday(), -30);
  // statement_costs is only embedded to find the SOAs that have none.
  const live = () =>
    supabase
      .from("statements")
      .select("id, soa_no, bill_to_name, statement_costs(statement_id)")
      .is("deleted_at", null)
      .order("issue_date", { ascending: false })
      .limit(GAP_LIST_LIMIT);
  const confirmed = () =>
    live().eq("status", "confirmed").gte("issue_date", from).lte("issue_date", to);

  const [cost, service, stale] = await Promise.all([
    confirmed().is("statement_costs", null),
    confirmed().is("service_type", null),
    live().eq("status", "issued").lt("issue_date", staleBefore),
  ]);
  const rows = (result: typeof cost): GapSale[] => {
    if (result.error) logError("Failed to load SOAs to fix", result.error);
    return (result.data ?? []).map(({ id, soa_no, bill_to_name }) => ({ id, soa_no, bill_to_name }));
  };
  return { missingCost: rows(cost), missingService: rows(service), staleIssued: rows(stale) };
}

/**
 * Business costs (/admin/business-costs) per day, week or month, keyed by the
 * same start dates as the trend rows. No entry means no costs. Null when it
 * fails, so a failure never reads as ₱0.
 */
export async function loadBusinessCosts(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string,
  bucket: TrendBucket
): Promise<Map<string, number> | null> {
  const { data, error } = await supabase.rpc("business_costs_by_range", {
    p_from: from,
    p_to: to,
    p_bucket: bucket,
  });
  if (error || !data) {
    logError("business_costs_by_range failed", error);
    return null;
  }
  return new Map(data.map((row) => [row.bucket_start, Number(row.total)]));
}

/** New leads by the first day of each TrendRow (its `start`). */
export type LeadsTrend = Record<string, number>;

/** New leads for the same days, weeks or months as loadSalesTrend(). Null when it fails. */
export async function loadLeadsTrend(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string,
  bucket: TrendBucket
): Promise<LeadsTrend | null> {
  const { data, error } = await supabase.rpc("leads_trend_by_range", {
    p_from: from,
    p_to: to,
    p_bucket: bucket,
  });
  if (error || !data) {
    logError("leads_trend_by_range failed", error);
    return null;
  }
  return Object.fromEntries(data.map((row) => [row.bucket_start, Number(row.leads)]));
}

/** The range split into days, weeks or months. Null when it fails. */
export async function loadSalesTrend(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string,
  bucket: TrendBucket
): Promise<TrendRow[] | null> {
  const [{ data, error }, businessCosts] = await Promise.all([
    supabase.rpc("sales_trend_by_range", { p_from: from, p_to: to, p_bucket: bucket }),
    loadBusinessCosts(supabase, from, to, bucket),
  ]);
  if (error || !data) {
    logError("sales_trend_by_range failed", error);
    return null;
  }
  const today = manilaToday();
  return data.map((row) => ({
    start: row.bucket_start,
    end: row.bucket_end,
    future: row.bucket_start > today,
    bookings: Number(row.bookings),
    netSales: Number(row.net_sales),
    withCost: Number(row.with_cost),
    costs: Number(row.costs),
    profit: Number(row.profit),
    businessCosts: businessCosts ? (businessCosts.get(row.bucket_start) ?? 0) : null,
    collected: Number(row.collected),
    outstanding: Number(row.outstanding),
    overdue: Number(row.overdue),
    overdueCount: Number(row.overdue_count),
  }));
}

export const LEAD_SOURCE_LABELS: Record<string, string> = {
  website: "Website inquiry",
  meta_lead_ad: "Meta lead ad",
  messenger: "Messenger",
  manual: "Added by staff",
  no_contact: "No CRM contact",
};
