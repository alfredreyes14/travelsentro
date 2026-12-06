"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import { usdRateFormSchema, type UsdRateFormValues } from "@/lib/currency/usd-rate";
import { USD_CONVERSION_PATH } from "@/lib/variables/paths";
import { logError } from "@/lib/log";

/** Saves the USD -> PHP rate poster imports use. Admins only. */
export async function saveUsdRate(values: UsdRateFormValues): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = usdRateFormSchema.safeParse(values);
  if (!parsed.success) {
    return { ok: false, error: "Please enter a valid rate." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("currency_rates").upsert({
    currency: "USD",
    php_rate: parsed.data.phpRate,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  });

  if (error) {
    logError("saveUsdRate failed", error);
    return { ok: false, error: "Something went wrong saving the rate. Please try again." };
  }

  revalidatePath(USD_CONVERSION_PATH);
  return { ok: true };
}
