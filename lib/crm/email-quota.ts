import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/lib/log";

/** Resend's free tier: 100 emails per rolling 24 hours, across all sends. */
export const DAILY_EMAIL_LIMIT = 100;

/**
 * Emails left in the rolling 24h window (Resend enforces a rolling window,
 * not a calendar day). Counts every logged email, sent or failed: CRM
 * messages and SOA emails (statements, receipts, payment reminders), via
 * emails_sent_last_day(). Website auto-replies and staff alerts aren't
 * logged; callers keep a reserve for them.
 */
export async function remainingEmailQuota(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase.rpc("emails_sent_last_day");
  if (!error && typeof data === "number") {
    return Math.max(0, DAILY_EMAIL_LIMIT - data);
  }

  // The function is missing (migration not run yet) or failed: count CRM
  // messages only, as before it existed.
  logError("emails_sent_last_day failed", error);
  const { count } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("channel", "email")
    .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

  return Math.max(0, DAILY_EMAIL_LIMIT - (count ?? 0));
}
