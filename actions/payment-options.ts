"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  paymentOptionFormSchema,
  type PaymentOptionFormValues,
} from "@/lib/payment-options/schema";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving the payment option. Please try again.";
const idSchema = z.uuid();

function revalidatePaymentOptions() {
  revalidatePath("/admin/payment-options");
  // The SOA form lists what prints on the SOA.
  revalidatePath("/admin/soa", "layout");
}

const blankToNull = (value: string | undefined) => value?.trim() || null;

/**
 * Adds (no id) or changes a payment option. SOAs print the current list,
 * so a change shows on every SOA downloaded or emailed from now on.
 */
export async function savePaymentOption(
  values: PaymentOptionFormValues,
  id?: string
): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = paymentOptionFormSchema.safeParse(values);
  if (!parsed.success || (id !== undefined && !idSchema.safeParse(id).success)) {
    return { ok: false, error: "Some fields are invalid. Please review the form and try again." };
  }

  const row = {
    name: parsed.data.name.trim(),
    account_name: blankToNull(parsed.data.accountName),
    account_number: blankToNull(parsed.data.accountNumber),
    details: blankToNull(parsed.data.details),
    is_active: parsed.data.isActive,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  const supabase = await createClient();
  let error;
  if (id) {
    ({ error } = await supabase.from("payment_options").update(row).eq("id", id));
  } else {
    // New options go to the end of the list.
    const { data: last, error: lastError } = await supabase
      .from("payment_options")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastError) {
      logError("savePaymentOption order read failed", lastError);
      return { ok: false, error: GENERIC_ERROR_MESSAGE };
    }
    ({ error } = await supabase
      .from("payment_options")
      .insert({ ...row, sort_order: (last?.sort_order ?? -1) + 1 }));
  }

  if (error) {
    logError("savePaymentOption failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePaymentOptions();
  return { ok: true };
}

/**
 * Saves the print order: ids in the order they should print. Ids that
 * aren't in the table are ignored by the update.
 */
export async function reorderPaymentOptions(ids: string[]): Promise<ActionResult> {
  await requireAdmin();
  const parsed = z.array(idSchema).max(100).safeParse(ids);
  if (!parsed.success) return { ok: false, error: GENERIC_ERROR_MESSAGE };

  const supabase = await createClient();
  const results = await Promise.all(
    parsed.data.map((id, index) =>
      supabase.from("payment_options").update({ sort_order: index }).eq("id", id)
    )
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    logError("reorderPaymentOptions failed", failed.error);
    return { ok: false, error: "Something went wrong saving the order. Please try again." };
  }

  revalidatePaymentOptions();
  return { ok: true };
}

export async function deletePaymentOption(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!idSchema.safeParse(id).success) return { ok: false, error: GENERIC_ERROR_MESSAGE };

  const supabase = await createClient();
  const { error } = await supabase.from("payment_options").delete().eq("id", id);
  if (error) {
    logError("deletePaymentOption failed", error);
    return {
      ok: false,
      error: "Something went wrong deleting the payment option. Please try again.",
    };
  }

  revalidatePaymentOptions();
  return { ok: true };
}
