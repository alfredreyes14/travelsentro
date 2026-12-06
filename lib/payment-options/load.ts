import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";
import type { PaymentOptionForPdf } from "@/lib/payment-options/schema";
import { logError } from "@/lib/log";

/**
 * The payment options that print on SOAs, in their set order. Read as the
 * signed-in user (RLS: admins and SOA users). An error gives an empty list
 * -- the SOA still prints, just without the payment options.
 */
export async function loadActivePaymentOptions(
  supabase: SupabaseClient<Database>
): Promise<PaymentOptionForPdf[]> {
  const { data, error } = await supabase
    .from("payment_options")
    .select("name, account_name, account_number, details")
    .eq("is_active", true)
    .order("sort_order")
    .order("name");
  if (error) {
    logError("Failed to load payment options", error);
    return [];
  }
  return (data ?? []).map((row) => ({
    name: row.name,
    accountName: row.account_name,
    accountNumber: row.account_number,
    details: row.details,
  }));
}
