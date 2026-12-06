import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { PaymentTermSettings } from "@/components/admin/payment-terms/payment-term-settings";
import { parseStoredRules, type PaymentTermRow } from "@/lib/payment-terms/schema";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Payment Terms | TravelSentro Admin",
};

/** The payment terms staff can pick on an SOA. Admins only. */
export default async function PaymentTermsPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_terms")
    .select("id, name, terms_text, rules, is_active, is_default, updated_at")
    .order("sort_order")
    .order("name");
  if (error) logError("Failed to load payment terms", error);

  const terms: PaymentTermRow[] = (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    termsText: row.terms_text,
    rules: parseStoredRules(row.rules),
    isActive: row.is_active,
    isDefault: row.is_default,
    updatedAt: row.updated_at,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payment Terms"
        description="The payment rules printed on an SOA, with an optional plan that fills in its payment schedule."
      />
      <PaymentTermSettings terms={terms} />
    </div>
  );
}
