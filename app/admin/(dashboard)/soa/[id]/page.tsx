import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { format, parseISO } from "date-fns";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadSoaFormOptions } from "@/lib/soa/soa-options";
import {
  previousSoaRowToFormValues,
  soaRowToFormValues,
  toSoaKind,
} from "@/lib/soa/soa-row";
import { PageHeader } from "@/components/admin/page-header";
import { PreviousSoaForm } from "@/components/admin/soa/previous-soa-form";
import { SoaForm } from "@/components/admin/soa/soa-form";
import type { SoaEmailDefaults } from "@/components/admin/soa/soa-shared";
import { loadLinkableReceipts } from "@/lib/receipts/receipt-options";
import {
  RECEIPT_PAYMENT_COLUMNS,
  receiptToPayment,
  sortPayments,
} from "@/lib/receipts/receipt-row";
import { SoaStatusCard } from "@/components/admin/soa/soa-status-card";
import { SoaCostsCard } from "@/components/admin/soa/soa-costs-card";
import { DeletedNotice } from "@/components/admin/soa/deleted-notice";
import { PaymentRemindersCard } from "@/components/admin/payment-reminders/payment-reminders-card";
import { costLineSchema } from "@/lib/soa/costs";
import { isViewableSoaFile } from "@/lib/soa/files";
import { toSoaStatus } from "@/lib/soa/status";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { logError } from "@/lib/log";
import { formatSoaNo } from "@/lib/soa/soa-number";
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

export const metadata: Metadata = {
  title: "Edit SOA | TravelSentro Admin",
};

// extractSoaLineItemsFromPoster inherits this page's segment config; same
// 2-minute cap as the quote page (60s client timeout + 1 retry).
export const maxDuration = 120;

export default async function EditSoaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const profile = await requireModuleOrRedirect("soa");

  const { id } = await params;
  const supabase = await createClient();

  const canSeeCosts = can(profile, "costs", "read");
  const canLinkReceipts = can(profile, "soa", "update");

  const [
    soaResult,
    options,
    emailsResult,
    receiptsResult,
    linkableReceipts,
    costsResult,
    customerChangesResult,
  ] = await Promise.all([
    supabase
      .from("statements")
      .select("*, deleter:profiles!statements_deleted_by_fkey(name, email)")
      .eq("id", id)
      .maybeSingle(),
    loadSoaFormOptions(supabase),
    supabase
      .from("statement_emails")
      .select("id, sent_to, status, sent_by_name, created_at, kind, receipts(receipt_no)")
      .eq("statement_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("receipts")
      .select(RECEIPT_PAYMENT_COLUMNS)
      .eq("statement_id", id)
      .is("deleted_at", null),
    canLinkReceipts ? loadLinkableReceipts(supabase, id) : Promise.resolve([]),
    canSeeCosts
      ? supabase.from("statement_costs").select("lines").eq("statement_id", id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("statement_contact_changes")
      .select("id, from_contact_id, to_contact_id, had_from, has_to, changed_by_name, changed_at")
      .eq("statement_id", id)
      .order("changed_at", { ascending: false }),
  ]);

  if (soaResult.error) logError("Failed to load statement", soaResult.error);
  if (!soaResult.data) notFound();
  if (emailsResult.error) logError("Failed to load SOA emails", emailsResult.error);
  if (receiptsResult.error) logError("Failed to load SOA receipts", receiptsResult.error);
  if (costsResult.error) logError("Failed to load SOA costs", costsResult.error);
  if (customerChangesResult.error) {
    logError("Failed to load SOA customer changes", customerChangesResult.error);
  }

  const { deleter, ...soa } = soaResult.data as typeof soaResult.data & {
    deleter: { name: string | null; email: string } | null;
  };
  const isDeleted = soa.deleted_at !== null;
  const kind = toSoaKind(soa.kind);
  const canCreateContact = can(profile, "leads", "create");
  const linkedContact = options.contacts.find((c) => c.id === soa.contact_id) ?? null;
  const linkedQuote = options.quotes.find((q) => q.id === soa.quote_id) ?? null;

  const emailDefaults: SoaEmailDefaults = {
    soaNo: soa.soa_no,
    originalNo: soa.original_no,
    billToName: soa.bill_to_name,
    contactEmail: linkedContact?.email ?? null,
  };
  // The embedded receipt is a to-one join; normalize whatever shape comes back.
  const emails = (emailsResult.data ?? []).map((email) => {
    const receipt = email.receipts as unknown as
      | { receipt_no: string }
      | Array<{ receipt_no: string }>
      | null;
    const receiptNo = (Array.isArray(receipt) ? receipt[0] : receipt)?.receipt_no ?? null;
    return { ...email, receiptNo };
  });
  const customerChanges = customerChangesResult.data ?? [];
  /** A customer in the history: linked by name if still in the CRM. */
  function customerName(contactId: string | null, had: boolean): string {
    if (!had) return "no customer";
    if (!contactId) return "an erased customer";
    return options.contacts.find((c) => c.id === contactId)?.name ?? "a customer you can't view";
  }
  const payments = sortPayments((receiptsResult.data ?? []).map(receiptToPayment));

  // Throws on malformed stored jsonb -> the admin error boundary, never a half-filled form.
  const previousValues = kind === "previous" ? previousSoaRowToFormValues(soa) : null;
  const generatedValues = kind === "generated" ? soaRowToFormValues(soa) : null;

  const storedCostLines = z.array(costLineSchema).safeParse(costsResult.data?.lines ?? []);
  const costLines = storedCostLines.success ? storedCostLines.data : [];
  if (!storedCostLines.success) logError("Malformed SOA cost lines", storedCostLines.error);

  const status = toSoaStatus(soa.status);
  const day = (value: string | null) => (value ? format(new Date(value), "MMM d, yyyy") : null);
  const nextDueLabel =
    soa.next_due_date && Number(soa.balance) > 0
      ? format(parseISO(soa.next_due_date), "MMM d, yyyy")
      : null;

  const shared = {
    soaId: soa.id,
    readOnly: isDeleted,
    contacts: options.contacts,
    quotes: options.quotes,
    packages: options.packages,
    existingTags: options.existingTags,
    canCreateContact,
    emailDefaults,
    payments,
    linkableReceipts,
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={formatSoaNo(soa.soa_no)}
        description={
          kind === "previous"
            ? `Previous SOA${soa.original_no ? ` ${soa.original_no}` : ""} · ${soa.bill_to_name}`
            : soa.bill_to_name
        }
      >
        <div className="flex flex-col items-start gap-1 sm:items-end">
          {linkedContact ? (
            <Link
              href={`/admin/crm/${linkedContact.id}`}
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              Open contact: {linkedContact.name}
            </Link>
          ) : null}
          {linkedQuote ? (
            <Link
              href={`/admin/quotes/${linkedQuote.id}`}
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              Open quote: {linkedQuote.quoteNo}
            </Link>
          ) : null}
        </div>
      </PageHeader>

      {isDeleted ? (
        <DeletedNotice
          kind="soa"
          id={soa.id}
          label={formatSoaNo(soa.soa_no)}
          deletedLabel={`Deleted ${day(soa.deleted_at)}${
            deleter ? ` by ${deleter.name?.trim() || deleter.email}` : ""
          }`}
          note="It doesn't count on the sales dashboard."
        />
      ) : (
        <SoaStatusCard
          soaId={soa.id}
          status={status}
          confirmedLabel={day(soa.confirmed_at)}
          cancelledLabel={day(soa.cancelled_at)}
          cancelReason={soa.cancel_reason}
        />
      )}

      {previousValues ? (
        <PreviousSoaForm
          {...shared}
          defaultValues={previousValues}
          savedFile={
            soa.file_name && soa.file_size_bytes
              ? {
                  name: soa.file_name,
                  sizeBytes: soa.file_size_bytes,
                  viewable: isViewableSoaFile(soa.file_content_type),
                }
              : null
          }
        />
      ) : (
        <SoaForm
          {...shared}
          vouchers={options.vouchers}
          taxes={options.taxes}
          fees={options.fees}
          paymentOptions={options.paymentOptions}
          defaultValues={generatedValues!}
        />
      )}

      {canSeeCosts && !isDeleted ? (
        <SoaCostsCard
          statementId={soa.id}
          defaultValues={{ lines: costLines }}
          saleTotal={Number(soa.total_amount)}
          saleTax={Number(soa.tax_amount)}
        />
      ) : null}

      {!isDeleted && status !== "cancelled" ? (
        <PaymentRemindersCard
          soaId={soa.id}
          soaNo={soa.soa_no}
          paused={soa.reminders_paused}
          isConfirmed={status === "confirmed"}
          nextDueLabel={nextDueLabel}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Customer history</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {customerChanges.length === 0 ? (
            <p className="text-muted-foreground">The customer hasn&apos;t been changed.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {customerChanges.map((change) => (
                <li key={change.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 flex-1">
                    Changed from {customerName(change.from_contact_id, change.had_from)} to{" "}
                    {customerName(change.to_contact_id, change.has_to)}
                  </span>
                  <span className="text-muted-foreground">
                    {format(new Date(change.changed_at), "MMM d, yyyy h:mm a")}
                    {change.changed_by_name ? ` · ${change.changed_by_name}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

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
                  <span className="min-w-0 flex-1 truncate">
                    {email.kind === "receipt"
                      ? `${formatReceiptNo(email.receiptNo)} · `
                      : email.kind === "reminder"
                        ? "Payment reminder · "
                        : "Statement · "}
                    {email.sent_to}
                  </span>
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
    </div>
  );
}
