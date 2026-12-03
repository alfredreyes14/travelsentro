"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import { feeFormSchema, type FeeFormValues } from "@/lib/fees/fee-schema";
import { TAXES_AND_FEES_PATH } from "@/lib/variables/paths";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE = "Something went wrong saving the fee. Please try again.";
const idSchema = z.uuid();

function revalidateFees() {
  revalidatePath(TAXES_AND_FEES_PATH);
  // The SOA forms list the active fees.
  revalidatePath("/admin/soa", "layout");
}

/**
 * Adds (no id) or changes a fee. SOAs keep the fee as they were saved with
 * it, so a change here only affects SOAs that tick the fee from now on.
 */
export async function saveFee(values: FeeFormValues, id?: string): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = feeFormSchema.safeParse(values);
  if (!parsed.success || (id !== undefined && !idSchema.safeParse(id).success)) {
    return { ok: false, error: "Some fields are invalid. Please review the form and try again." };
  }

  const row = {
    name: parsed.data.name.trim(),
    fee_type: parsed.data.type,
    value: parsed.data.value,
    is_active: parsed.data.isActive,
    // A fee that's off can't be ticked by default.
    default_on: parsed.data.isActive && parsed.data.defaultOn,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("fees").update(row).eq("id", id)
    : await supabase.from("fees").insert(row);

  if (error) {
    logError("saveFee failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidateFees();
  return { ok: true };
}

/** Removes a fee from the list. SOAs that already have it keep it as saved. */
export async function deleteFee(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!idSchema.safeParse(id).success) return { ok: false, error: GENERIC_ERROR_MESSAGE };

  const supabase = await createClient();
  const { error } = await supabase.from("fees").delete().eq("id", id);
  if (error) {
    logError("deleteFee failed", error);
    return { ok: false, error: "Something went wrong deleting the fee. Please try again." };
  }

  revalidateFees();
  return { ok: true };
}
