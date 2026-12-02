import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/admin/page-header";
import { PaymentOptionSettings } from "@/components/admin/payment-options/payment-option-settings";
import type { PaymentOptionRow } from "@/lib/payment-options/schema";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Payment Options | TravelSentro Admin",
};

/** The bank accounts / e-wallets printed on SOAs. Admins only. */
export default async function PaymentOptionsPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_options")
    .select("id, name, account_name, account_number, details, is_active, sort_order")
    .order("sort_order")
    .order("name");
  if (error) logError("Failed to load payment options", error);

  const options: PaymentOptionRow[] = (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    accountName: row.account_name ?? "",
    accountNumber: row.account_number ?? "",
    details: row.details ?? "",
    isActive: row.is_active,
    sortOrder: row.sort_order,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payment Options"
        description="Bank accounts and e-wallets customers can pay to. They print on every SOA that still has a balance."
      />
      <PaymentOptionSettings options={options} />
    </div>
  );
}
