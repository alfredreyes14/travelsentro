import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";
import type { UsdRate } from "@/lib/currency/usd-rate";
import { logError } from "@/lib/log";

/**
 * The USD -> PHP rate from Settings > Variables > USD Conversion, or null
 * when none is set (or it couldn't be read).
 */
export async function loadUsdRate(supabase: SupabaseClient<Database>): Promise<UsdRate | null> {
  const { data, error } = await supabase
    .from("currency_rates")
    .select("php_rate, updated_at")
    .eq("currency", "USD")
    .maybeSingle();
  if (error) {
    logError("Failed to load the USD rate", error);
    return null;
  }
  if (!data) return null;
  const phpRate = Number(data.php_rate);
  return Number.isFinite(phpRate) && phpRate > 0
    ? { phpRate, updatedAt: data.updated_at }
    : null;
}
