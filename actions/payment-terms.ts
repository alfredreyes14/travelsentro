"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  paymentTermFormSchema,
  rulesToRow,
  type PaymentTermFormValues,
} from "@/lib/payment-terms/schema";
import { PAYMENT_TERMS_PATH } from "@/lib/variables/paths";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE = "Something went wrong saving the payment terms. Please try again.";
const idSchema = z.uuid();

function revalidatePaymentTerms() {
  revalidatePath(PAYMENT_TERMS_PATH);
  // The SOA forms list the active terms.
  revalidatePath("/admin/soa", "layout");
}

/**
 * Adds (no id) or changes payment terms. SOAs keep the wording they were
 * saved with, so a change here only affects SOAs that pick the terms from
 * now on.
 */
export async function savePaymentTerm(
  values: PaymentTermFormValues,
  id?: string
): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = paymentTermFormSchema.safeParse(values);
  if (!parsed.success || (id !== undefined && !idSchema.safeParse(id).success)) {
    return { ok: false, error: "Some fields are invalid. Please review the form and try again." };
  }

  // Terms that are off can't be the default.
  const isDefault = parsed.data.isActive && parsed.data.isDefault;
  const row = {
    name: parsed.data.name.trim(),
    terms_text: parsed.data.termsText.trim(),
    rules: rulesToRow(parsed.data.rules),
    is_active: parsed.data.isActive,
    is_default: isDefault,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  const supabase = await createClient();

  // Only one default: clear the old one first.
  if (isDefault) {
    let clear = supabase
      .from("payment_terms")
      .update({ is_default: false })
      .eq("is_default", true);
    if (id) clear = clear.neq("id", id);
    const { error } = await clear;
    if (error) {
      logError("savePaymentTerm clear default failed", error);
      return { ok: false, error: GENERIC_ERROR_MESSAGE };
    }
  }

  const { error } = id
    ? await supabase.from("payment_terms").update(row).eq("id", id)
    : await supabase.from("payment_terms").insert(row);

  if (error) {
    logError("savePaymentTerm failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePaymentTerms();
  return { ok: true };
}

/** Removes payment terms from the list. SOAs that used them keep their wording. */
export async function deletePaymentTerm(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!idSchema.safeParse(id).success) return { ok: false, error: GENERIC_ERROR_MESSAGE };

  const supabase = await createClient();
  const { error } = await supabase.from("payment_terms").delete().eq("id", id);
  if (error) {
    logError("deletePaymentTerm failed", error);
    return {
      ok: false,
      error: "Something went wrong deleting the payment terms. Please try again.",
    };
  }

  revalidatePaymentTerms();
  return { ok: true };
}
