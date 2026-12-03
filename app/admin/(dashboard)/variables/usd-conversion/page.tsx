import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { loadUsdRate } from "@/lib/currency/load-usd-rate";
import { PageHeader } from "@/components/admin/page-header";
import { UsdRateForm } from "@/components/admin/variables/usd-rate-form";

export const metadata: Metadata = {
  title: "USD Conversion | TravelSentro Admin",
};

/** The USD -> PHP rate poster imports use. Admins only. */
export default async function UsdConversionPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const rate = await loadUsdRate(supabase);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="USD Conversion"
        description="The peso rate used when a poster's prices are in US dollars."
      />
      <UsdRateForm rate={rate} />
    </div>
  );
}
