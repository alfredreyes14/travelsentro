import type { Metadata } from "next";
import Link from "next/link";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { loadReceiptSoaOptions } from "@/lib/receipts/receipt-options";
import { PageHeader } from "@/components/admin/page-header";
import { ReceiptForm } from "@/components/admin/receipts/receipt-form";
import { emptyReceiptValues } from "@/components/admin/receipts/receipt-form-schema";

export const metadata: Metadata = {
  title: "New Receipt | TravelSentro Admin",
};

/** ?soa= presets the SOA (used by the SOA page's "New receipt" link). */
export default async function NewReceiptPage({
  searchParams,
}: {
  searchParams: Promise<{ soa?: string }>;
}) {
  await requireModuleOrRedirect("soa", "create");
  const { soa } = await searchParams;

  const supabase = await createClient();
  const statements = await loadReceiptSoaOptions(supabase);
  // Only an SOA that really exists is preset.
  const preset = soa ? statements.find((s) => s.id === soa) : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="New Acknowledgement Receipt"
        description="Record a downpayment or partial payment. Pick the SOA it pays towards; the receipt number is given when you save."
      />

      {statements.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          A receipt is always for an SOA, and there are none yet.{" "}
          <Link href="/admin/soa/new" className="text-primary underline-offset-4 hover:underline">
            Create an SOA
          </Link>{" "}
          first.
        </p>
      ) : (
        <ReceiptForm
          statements={statements}
          defaultValues={emptyReceiptValues(preset?.id ?? "")}
        />
      )}
    </div>
  );
}
