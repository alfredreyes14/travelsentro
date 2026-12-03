"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import { taxFormSchema, type TaxFormValues } from "@/lib/taxes/tax-schema";
import { TAXES_AND_FEES_PATH } from "@/lib/variables/paths";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE = "Something went wrong saving the tax. Please try again.";
const idSchema = z.uuid();

function revalidateTaxes() {
  revalidatePath(TAXES_AND_FEES_PATH);
  // The SOA forms list the active taxes.
  revalidatePath("/admin/soa", "layout");
}

/**
 * Adds (no id) or changes a tax. SOAs keep the rate they were saved with,
 * so a change here only affects SOAs that tick the tax from now on.
 */
export async function saveTax(values: TaxFormValues, id?: string): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = taxFormSchema.safeParse(values);
  if (!parsed.success || (id !== undefined && !idSchema.safeParse(id).success)) {
    return { ok: false, error: "Some fields are invalid. Please review the form and try again." };
  }

  const row = {
    name: parsed.data.name.trim(),
    rate: parsed.data.rate,
    is_active: parsed.data.isActive,
    // A tax that's off can't be ticked by default.
    default_on: parsed.data.isActive && parsed.data.defaultOn,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("taxes").update(row).eq("id", id)
    : await supabase.from("taxes").insert(row);

  if (error) {
    logError("saveTax failed", error);
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidateTaxes();
  return { ok: true };
}

/** Removes a tax from the list. SOAs that already have it keep it as saved. */
export async function deleteTax(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!idSchema.safeParse(id).success) return { ok: false, error: GENERIC_ERROR_MESSAGE };

  const supabase = await createClient();
  const { error } = await supabase.from("taxes").delete().eq("id", id);
  if (error) {
    logError("deleteTax failed", error);
    return { ok: false, error: "Something went wrong deleting the tax. Please try again." };
  }

  revalidateTaxes();
  return { ok: true };
}
