import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { FEE_TYPES, type FeeType } from "@/components/admin/soa/soa-form-schema";
import { toClientType, type ClientType } from "@/lib/crm/stage";
import type { Database } from "@/types/database";
import { logError } from "@/lib/log";
import { loadActivePaymentOptions } from "@/lib/payment-options/load";
import type { PaymentOptionForPdf } from "@/lib/payment-options/schema";
import { parseStoredRules, type PaymentTermOption } from "@/lib/payment-terms/schema";

export type SoaContactOption = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  clientType: ClientType;
};

export type SoaQuoteOption = {
  id: string;
  quoteNo: string;
  title: string;
  customerName: string | null;
  contactId: string | null;
};

export type SoaPackageOption = {
  id: string;
  name: string;
};

/** A tax from the tax settings page, as offered on the SOA form. */
export type SoaTaxOption = {
  id: string;
  name: string;
  rate: number;
  defaultOn: boolean;
};

/** A fee from the fees settings page, as offered on the SOA form. */
export type SoaFeeOption = {
  id: string;
  name: string;
  type: FeeType;
  value: number;
  defaultOn: boolean;
};

const isFeeType = (value: string): value is FeeType =>
  (FEE_TYPES as readonly string[]).includes(value);

export type SoaVoucherOption = {
  id: string;
  voucherNo: string;
  title: string;
  valueLabel: string;
  code: string | null;
  status: string;
  contactId: string | null;
};

/**
 * Contacts (with tags, for the "New contact" dialog), quotes and usable
 * vouchers for the SOA forms' pickers. Vouchers are
 * RLS-gated by Vouchers View, so staff without it just get an empty
 * list and type the voucher in by hand.
 */
export async function loadSoaFormOptions(
  supabase: SupabaseClient<Database>
): Promise<{
  contacts: SoaContactOption[];
  vouchers: SoaVoucherOption[];
  quotes: SoaQuoteOption[];
  packages: SoaPackageOption[];
  taxes: SoaTaxOption[];
  fees: SoaFeeOption[];
  paymentTerms: PaymentTermOption[];
  paymentOptions: PaymentOptionForPdf[];
  existingTags: string[];
}> {
  const [
    contactsResult,
    vouchersResult,
    tagsResult,
    quotesResult,
    packagesResult,
    taxesResult,
    feesResult,
    termsResult,
    paymentOptions,
  ] = await Promise.all([
    supabase.from("contacts").select("id, name, email, phone, client_type").order("name"),
    supabase
      .from("vouchers")
      .select("id, voucher_no, title, value_label, code, status, contact_id")
      .in("status", ["available", "assigned", "redeemed"])
      .order("created_at", { ascending: false }),
    supabase.rpc("list_contact_tags"),
    supabase
      .from("quotes")
      .select("id, quote_no, title, customer_name, contact_id")
      .order("updated_at", { ascending: false }),
    supabase.from("packages").select("id, name").order("name"),
    supabase
      .from("taxes")
      .select("id, name, rate, default_on")
      .eq("is_active", true)
      .order("sort_order")
      .order("name"),
    supabase
      .from("fees")
      .select("id, name, fee_type, value, default_on")
      .eq("is_active", true)
      .order("sort_order")
      .order("name"),
    supabase
      .from("payment_terms")
      .select("id, name, terms_text, rules, is_default")
      .eq("is_active", true)
      .order("sort_order")
      .order("name"),
    loadActivePaymentOptions(supabase),
  ]);

  if (contactsResult.error) logError("Failed to load contacts", contactsResult.error);
  if (vouchersResult.error) logError("Failed to load vouchers", vouchersResult.error);
  if (quotesResult.error) logError("Failed to load quotes", quotesResult.error);
  if (packagesResult.error) logError("Failed to load packages", packagesResult.error);
  if (taxesResult.error) logError("Failed to load taxes", taxesResult.error);
  if (feesResult.error) logError("Failed to load fees", feesResult.error);
  if (termsResult.error) logError("Failed to load payment terms", termsResult.error);

  return {
    paymentOptions,
    contacts: (contactsResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      clientType: toClientType(row.client_type),
    })),
    existingTags: tagsResult.data ?? [],
    quotes: (quotesResult.data ?? []).map((row) => ({
      id: row.id,
      quoteNo: row.quote_no,
      title: row.title,
      customerName: row.customer_name,
      contactId: row.contact_id,
    })),
    packages: (packagesResult.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    taxes: (taxesResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      rate: Number(row.rate),
      defaultOn: row.default_on,
    })),
    fees: (feesResult.data ?? []).flatMap((row) =>
      isFeeType(row.fee_type)
        ? [
            {
              id: row.id,
              name: row.name,
              type: row.fee_type,
              value: Number(row.value),
              defaultOn: row.default_on,
            },
          ]
        : []
    ),
    paymentTerms: (termsResult.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      termsText: row.terms_text,
      rules: parseStoredRules(row.rules),
      isDefault: row.is_default,
    })),
    vouchers: (vouchersResult.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      voucherNo: row.voucher_no,
      valueLabel: row.value_label,
      code: row.code,
      status: row.status,
      contactId: row.contact_id,
    })),
  };
}
