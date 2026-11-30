import type { Metadata } from "next";
import Link from "next/link";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { RECEIPT_PAYMENT_COLUMNS, receiptToPayment } from "@/lib/receipts/receipt-row";
import { formatPeso, sumCents } from "@/lib/soa/totals";
import { PageHeader } from "@/components/admin/page-header";
import { ReceiptsTable, type ReceiptListItem } from "@/components/admin/receipts/receipts-table";
import { Button } from "@/components/ui/button";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Acknowledgement Receipts | TravelSentro Admin",
};

export default async function AdminReceiptsPage() {
  // Gate independent of nav hiding; RLS is the second layer.
  const profile = await requireModuleOrRedirect("soa");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("receipts")
    .select(
      `${RECEIPT_PAYMENT_COLUMNS}, deleted_at, statements(id, soa_no, bill_to_name), deleter:profiles!receipts_deleted_by_fkey(name, email)`
    )
    .order("receipt_date", { ascending: false })
    .order("receipt_no", { ascending: false });

  if (error) logError("Failed to load receipts", error);

  // The embedded SOA is a to-one join; the generated types model it as an
  // array, so cast (same approach as the SOA list).
  const rows = (data ?? []) as unknown as Array<
    Parameters<typeof receiptToPayment>[0] & {
      deleted_at: string | null;
      statements: { id: string; soa_no: string; bill_to_name: string } | null;
      deleter: { name: string | null; email: string } | null;
    }
  >;

  const receipts: ReceiptListItem[] = rows.flatMap((row) => {
    if (!row.statements) return [];
    const payment = receiptToPayment(row);
    return [
      {
        id: payment.receiptId,
        receiptNo: payment.receiptNo,
        date: payment.date,
        amount: payment.amount,
        method: payment.method ?? "",
        purpose: payment.purpose ?? "",
        statement: {
          id: row.statements.id,
          soaNo: row.statements.soa_no,
          billToName: row.statements.bill_to_name,
        },
        deletedAt: row.deleted_at,
        deletedByName: row.deleter ? row.deleter.name?.trim() || row.deleter.email : null,
      },
    ];
  });

  const thisYear = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 4);
  const live = receipts.filter((r) => !r.deletedAt);
  const receivedThisYear =
    sumCents(live.filter((r) => r.date.startsWith(thisYear)).map((r) => r.amount)) / 100;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Acknowledgement Receipts"
        description="Downpayments and partial payments. Each receipt is for one SOA and counts as paid on it."
      >
        {can(profile, "soa", "create") ? (
          <Button size="lg" nativeButton={false} render={<Link href="/admin/receipts/new" />}>
            New Receipt
          </Button>
        ) : null}
      </PageHeader>

      {live.length > 0 ? (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            [`Received in ${thisYear}`, formatPeso(receivedThisYear)],
            ["Receipts", String(live.length)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border p-4">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-heading text-[22px] font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <ReceiptsTable receipts={receipts} />
    </div>
  );
}
