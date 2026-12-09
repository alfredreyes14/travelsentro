import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toSoaStatus, type SoaStatus } from "@/lib/soa/status";
import type { Database } from "@/types/database";
import { logError } from "@/lib/log";
import { sameCustomer } from "@/lib/receipts/same-customer";

/** An SOA as offered in the AR form's "For SOA" picker. */
export type ReceiptSoaOption = {
  id: string;
  soaNo: string;
  originalNo: string | null;
  billToName: string;
  contactId: string | null;
  status: SoaStatus;
  total: number;
  paid: number;
  balance: number;
  contactEmail: string | null;
};

/**
 * Every SOA that isn't deleted, newest first; `includeId` adds one more
 * even if deleted (a deleted receipt's own SOA, shown read-only). RLS (SOA
 * View) decides what's listed.
 */
export async function loadReceiptSoaOptions(
  supabase: SupabaseClient<Database>,
  includeId?: string
): Promise<ReceiptSoaOption[]> {
  let query = supabase
    .from("statements")
    .select(
      "id, soa_no, original_no, bill_to_name, contact_id, status, total_amount, amount_paid, balance, contacts(email)"
    );
  query = includeId && /^[0-9a-f-]{36}$/i.test(includeId)
    ? query.or(`deleted_at.is.null,id.eq.${includeId}`)
    : query.is("deleted_at", null);
  const { data, error } = await query
    .order("issue_date", { ascending: false })
    .order("soa_no", { ascending: false });

  if (error) logError("Failed to load SOAs for receipts", error);

  // The embedded contact is a to-one join; the generated types model it as
  // an array, so cast (same approach as the SOA list).
  const rows = (data ?? []) as unknown as Array<{
    id: string;
    soa_no: string;
    original_no: string | null;
    bill_to_name: string;
    contact_id: string | null;
    status: string;
    total_amount: number;
    amount_paid: number;
    balance: number;
    contacts: { email: string | null } | null;
  }>;

  return rows.map((row) => ({
    id: row.id,
    soaNo: row.soa_no,
    originalNo: row.original_no,
    billToName: row.bill_to_name,
    contactId: row.contact_id,
    status: toSoaStatus(row.status),
    total: Number(row.total_amount),
    paid: Number(row.amount_paid),
    balance: Number(row.balance),
    contactEmail: row.contacts?.email ?? null,
  }));
}

/** An AR on some SOA, as offered in the SOA maker's "Link a receipt" picker. */
export type LinkableReceipt = {
  id: string;
  receiptNo: string;
  date: string;
  amount: number;
  statementId: string;
  soaNo: string;
  billToName: string;
};

/**
 * Every active AR on another SOA for the same customer as this one,
 * newest first. ARs only move between SOAs for the same customer.
 */
export async function loadLinkableReceipts(
  supabase: SupabaseClient<Database>,
  statementId: string
): Promise<LinkableReceipt[]> {
  const [{ data: soa, error: soaError }, { data, error }] = await Promise.all([
    supabase.from("statements").select("contact_id, bill_to_name").eq("id", statementId).maybeSingle(),
    supabase
      .from("receipts")
      .select(
        "id, receipt_no, receipt_date, amount, statement_id, statements(soa_no, bill_to_name, contact_id)"
      )
      .neq("statement_id", statementId)
      .is("deleted_at", null)
      .order("receipt_date", { ascending: false })
      .order("receipt_no", { ascending: false }),
  ]);

  if (soaError) logError("Failed to load SOA for linking receipts", soaError);
  if (error) logError("Failed to load receipts to link", error);
  if (!soa) return [];
  const customer = { contactId: soa.contact_id, billToName: soa.bill_to_name };

  const rows = (data ?? []) as unknown as Array<{
    id: string;
    receipt_no: string;
    receipt_date: string;
    amount: number;
    statement_id: string;
    statements: { soa_no: string; bill_to_name: string; contact_id: string | null } | null;
  }>;

  return rows
    .filter(
      (row) =>
        row.statements &&
        sameCustomer(customer, {
          contactId: row.statements.contact_id,
          billToName: row.statements.bill_to_name,
        })
    )
    .map((row) => ({
      id: row.id,
      receiptNo: row.receipt_no,
      date: row.receipt_date,
      amount: Number(row.amount),
      statementId: row.statement_id,
      soaNo: row.statements?.soa_no ?? "",
      billToName: row.statements?.bill_to_name ?? "",
    }));
}
