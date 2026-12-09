import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { loadReceiptSoaOptions } from "@/lib/receipts/receipt-options";
import { receiptRowToFormValues } from "@/lib/receipts/receipt-row";
import { PageHeader } from "@/components/admin/page-header";
import { ReceiptForm } from "@/components/admin/receipts/receipt-form";
import { DeletedNotice } from "@/components/admin/soa/deleted-notice";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { logError } from "@/lib/log";
import { formatSoaNo } from "@/lib/soa/soa-number";
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

export const metadata: Metadata = {
  title: "Receipt | TravelSentro Admin",
};

export default async function EditReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModuleOrRedirect("soa");

  const { id } = await params;
  const supabase = await createClient();

  const [receiptResult, emailsResult, movesResult] = await Promise.all([
    supabase
      .from("receipts")
      .select("*, deleter:profiles!receipts_deleted_by_fkey(name, email)")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("statement_emails")
      .select("id, sent_to, status, sent_by_name, created_at")
      .eq("receipt_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("receipt_moves")
      .select(
        "id, from_statement_id, to_statement_id, from_soa_no, to_soa_no, moved_by_name, moved_at"
      )
      .eq("receipt_id", id)
      .order("moved_at", { ascending: false }),
  ]);

  if (receiptResult.error) logError("Failed to load receipt", receiptResult.error);
  if (!receiptResult.data) notFound();
  if (emailsResult.error) logError("Failed to load receipt emails", emailsResult.error);
  if (movesResult.error) logError("Failed to load receipt moves", movesResult.error);

  const { deleter, ...receipt } = receiptResult.data as typeof receiptResult.data & {
    deleter: { name: string | null; email: string } | null;
  };
  const isDeleted = receipt.deleted_at !== null;
  // A deleted receipt's own SOA is listed even if that SOA is deleted too.
  const statements = await loadReceiptSoaOptions(supabase, receipt.statement_id);
  const soa = statements.find((s) => s.id === receipt.statement_id) ?? null;
  const emails = emailsResult.data ?? [];
  const moves = movesResult.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={formatReceiptNo(receipt.receipt_no)}
        description={soa ? `${soa.billToName} · ${formatSoaNo(soa.soaNo)}` : "Acknowledgement Receipt"}
      >
        {soa ? (
          <Link
            href={`/admin/soa/${soa.id}`}
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            Open {formatSoaNo(soa.soaNo)}
          </Link>
        ) : null}
      </PageHeader>

      {isDeleted ? (
        <DeletedNotice
          kind="receipt"
          id={receipt.id}
          label={formatReceiptNo(receipt.receipt_no)}
          deletedLabel={`Deleted ${format(new Date(receipt.deleted_at!), "MMM d, yyyy")}${
            deleter ? ` by ${deleter.name?.trim() || deleter.email}` : ""
          }`}
          note={`It doesn't count as paid on ${soa ? formatSoaNo(soa.soaNo) : "its SOA"}.`}
        />
      ) : null}

      <ReceiptForm
        readOnly={isDeleted}
        statements={statements}
        defaultValues={receiptRowToFormValues(receipt)}
        saved={{
          id: receipt.id,
          receiptNo: receipt.receipt_no,
          statementId: receipt.statement_id,
          amount: Number(receipt.amount),
          year: receipt.receipt_date.slice(0, 4),
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle>Email history</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {emails.length === 0 ? (
            <p className="text-muted-foreground">Not emailed yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {emails.map((email) => (
                <li key={email.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Badge variant={email.status === "sent" ? "secondary" : "destructive"}>
                    {email.status === "sent" ? "Sent" : "Failed"}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">{email.sent_to}</span>
                  <span className="text-muted-foreground">
                    {format(new Date(email.created_at), "MMM d, yyyy h:mm a")}
                    {email.sent_by_name ? ` · ${email.sent_by_name}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Move history</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {moves.length === 0 ? (
            <p className="text-muted-foreground">Never moved to another SOA.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {moves.map((move) => (
                <li key={move.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 flex-1">
                    Moved from <SoaLink id={move.from_statement_id} soaNo={move.from_soa_no} /> to{" "}
                    <SoaLink id={move.to_statement_id} soaNo={move.to_soa_no} />
                  </span>
                  <span className="text-muted-foreground">
                    {format(new Date(move.moved_at), "MMM d, yyyy h:mm a")}
                    {move.moved_by_name ? ` · ${move.moved_by_name}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SoaLink({ id, soaNo }: { id: string | null; soaNo: string }) {
  if (!id) return <span className="font-mono">{formatSoaNo(soaNo)}</span>;
  return (
    <Link
      href={`/admin/soa/${id}`}
      className="font-mono text-primary underline-offset-4 hover:underline"
    >
      {formatSoaNo(soaNo)}
    </Link>
  );
}
