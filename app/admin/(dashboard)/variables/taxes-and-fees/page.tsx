import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { TaxSettings } from "@/components/admin/taxes/tax-settings";
import { FeeSettings } from "@/components/admin/fees/fee-settings";
import type { TaxRow } from "@/lib/taxes/tax-schema";
import { FEE_TYPES, type FeeRow, type FeeType } from "@/lib/fees/fee-schema";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Taxes & Fees | TravelSentro Admin",
};

const isFeeType = (value: string): value is FeeType =>
  (FEE_TYPES as readonly string[]).includes(value);

/** The taxes and fees SOAs can add on top of their total. Admins only. */
export default async function TaxesAndFeesPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const [taxesResult, feesResult] = await Promise.all([
    supabase
      .from("taxes")
      .select("id, name, rate, is_active, default_on, updated_at")
      .order("sort_order")
      .order("name"),
    supabase
      .from("fees")
      .select("id, name, fee_type, value, is_active, default_on, updated_at")
      .order("sort_order")
      .order("name"),
  ]);
  if (taxesResult.error) logError("Failed to load taxes", taxesResult.error);
  if (feesResult.error) logError("Failed to load fees", feesResult.error);

  const taxes: TaxRow[] = (taxesResult.data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    rate: Number(row.rate),
    isActive: row.is_active,
    defaultOn: row.default_on,
    updatedAt: row.updated_at,
  }));

  const fees: FeeRow[] = (feesResult.data ?? []).flatMap((row) =>
    isFeeType(row.fee_type)
      ? [
          {
            id: row.id,
            name: row.name,
            type: row.fee_type,
            value: Number(row.value),
            isActive: row.is_active,
            defaultOn: row.default_on,
            updatedAt: row.updated_at,
          },
        ]
      : []
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Taxes & Fees"
        description="Taxes and fees staff can tick on an SOA. Order on the SOA: subtotal − discounts + taxes + fees."
      />

      <section className="flex flex-col gap-4" aria-labelledby="taxes-heading">
        <div className="flex flex-col gap-1">
          <h2 id="taxes-heading" className="font-heading text-lg font-semibold">
            Taxes
          </h2>
          <p className="text-sm text-muted-foreground">
            Prices are tax-exclusive, so a ticked tax is added on top of the amount after
            discounts.
          </p>
        </div>
        <TaxSettings taxes={taxes} />
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="fees-heading">
        <div className="flex flex-col gap-1">
          <h2 id="fees-heading" className="font-heading text-lg font-semibold">
            Fees
          </h2>
          <p className="text-sm text-muted-foreground">
            Extra charges such as a service or card fee. Each ticked fee prints as its own line
            on the SOA.
          </p>
        </div>
        <FeeSettings fees={fees} />
      </section>
    </div>
  );
}
