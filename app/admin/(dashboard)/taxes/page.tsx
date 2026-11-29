import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { TaxSettings } from "@/components/admin/taxes/tax-settings";
import type { TaxRow } from "@/lib/taxes/tax-schema";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Taxes | TravelSentro Admin",
};

/** The taxes SOAs can add on top of their total. Admins only. */
export default async function TaxesPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("taxes")
    .select("id, name, rate, is_active, default_on, updated_at")
    .order("sort_order")
    .order("name");
  if (error) logError("Failed to load taxes", error);

  const taxes: TaxRow[] = (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    rate: Number(row.rate),
    isActive: row.is_active,
    defaultOn: row.default_on,
    updatedAt: row.updated_at,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Taxes"
        description="Taxes staff can tick on an SOA. Prices are tax-exclusive, so a ticked tax is added on top of the amount after discounts."
      />
      <TaxSettings taxes={taxes} />
    </div>
  );
}
