import type { Metadata } from "next";
import Link from "next/link";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { BUSINESS_COSTS_PATH, type BusinessCostRow } from "@/lib/business-costs/schema";
import { manilaToday } from "@/lib/events/event-dates";
import { logError } from "@/lib/log";
import { BusinessCosts } from "@/components/admin/business-costs/business-costs";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Business Costs | TravelSentro Admin",
};

/** Supabase returns at most this many rows per request. */
const PAGE_SIZE = 1000;

type Client = Awaited<ReturnType<typeof createClient>>;

/** Every cost dated in the year, newest first. Null when it fails. */
async function loadYear(supabase: Client, year: number): Promise<BusinessCostRow[] | null> {
  const rows: BusinessCostRow[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("business_costs")
      .select("id, description, cost_date, amount")
      .gte("cost_date", `${year}-01-01`)
      .lte("cost_date", `${year}-12-31`)
      .order("cost_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) {
      logError("Failed to load business costs", error);
      return null;
    }
    rows.push(
      ...data.map((row) => ({
        id: row.id,
        description: row.description,
        costDate: row.cost_date,
        amount: Number(row.amount),
      }))
    );
    if (data.length < PAGE_SIZE) return rows;
  }
}

/** Rent, permits and other costs of running the business. Admins only. */
export default async function BusinessCostsPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string | string[] }>;
}) {
  await requireAdminOrRedirect();

  const today = manilaToday();
  const thisYear = Number(today.slice(0, 4));
  const { year: wanted } = await searchParams;
  const year = typeof wanted === "string" && /^[12]\d{3}$/.test(wanted) ? Number(wanted) : thisYear;

  const supabase = await createClient();
  const edge = (ascending: boolean) =>
    supabase.from("business_costs").select("cost_date").order("cost_date", { ascending }).limit(1);
  const [costs, oldest, newest] = await Promise.all([
    loadYear(supabase, year),
    edge(true),
    edge(false),
  ]);

  const known = [oldest, newest].flatMap((r) =>
    (r.data ?? []).map((row) => Number(row.cost_date.slice(0, 4)))
  );
  const first = Math.min(thisYear, year, ...known);
  const last = Math.max(thisYear, year, ...known);
  const years = Array.from({ length: last - first + 1 }, (_, i) => last - i);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Business Costs"
        description="Rent, permit renewals and other costs of running the business. They are taken off profit on the dashboard."
      />
      {years.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Year">
          {years.map((y) => (
            <Button
              key={y}
              size="sm"
              variant={y === year ? "default" : "outline"}
              nativeButton={false}
              render={<Link href={`${BUSINESS_COSTS_PATH}?year=${y}`} />}
            >
              {y}
            </Button>
          ))}
        </div>
      ) : null}
      {costs ? (
        <BusinessCosts costs={costs} year={year} today={today} />
      ) : (
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          The costs couldn&apos;t load. Refresh the page to try again.
        </p>
      )}
    </div>
  );
}
