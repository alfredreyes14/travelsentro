import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";
import { logError } from "@/lib/log";

/** What sales_dashboard() returns (latest: supabase/migrations/*_sales_dashboard_costs_and_leads.sql). */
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
   * kind 'package': label is the package name. kind 'service': a sale with
   * no package, label is its service key. No kind: the database doesn't
   * have the newer function yet, and label is ready to show.
   */
  by_package: Array<{
    kind?: "package" | "service";
    label: string;
    bookings: number;
    pax: number;
    net_sales: number;
  }>;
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

export type TrendRow = {
  month: string;
  bookings: number;
  netSales: number;
  withCost: number;
  /** Costs of the SOAs with costs entered. Null when the database doesn't return them yet. */
  costs: number | null;
  profit: number;
  collected: number;
};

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

export async function loadSalesTrend(
  supabase: SupabaseClient<Database>,
  months = 12
): Promise<TrendRow[]> {
  const { data, error } = await supabase.rpc("sales_trend", { p_months: months });
  if (error) {
    logError("sales_trend failed", error);
    return [];
  }
  return (data ?? []).map((row) => ({
    month: row.month,
    bookings: Number(row.bookings),
    netSales: Number(row.net_sales),
    withCost: Number(row.with_cost),
    costs: row.costs == null ? null : Number(row.costs),
    profit: Number(row.profit),
    collected: Number(row.collected),
  }));
}

export const LEAD_SOURCE_LABELS: Record<string, string> = {
  website: "Website inquiry",
  meta_lead_ad: "Meta lead ad",
  messenger: "Messenger",
  manual: "Added by staff",
  no_contact: "No CRM contact",
};
