"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { deleteErasedFiles, RETENTION_CHOICES, toEraseOutcome } from "@/lib/privacy/erase";
import type { ActionResult } from "@/lib/action-result";
import { logError } from "@/lib/log";

const DELETE_ERROR_MESSAGE = "Something went wrong deleting this customer. Please try again.";
const SETTINGS_ERROR_MESSAGE = "Something went wrong saving the clean-up setting. Please try again.";

const deleteSchema = z.object({
  contactId: z.uuid(),
  deleteQuotes: z.boolean(),
  deleteStatements: z.boolean(),
});

/**
 * "Delete this customer": erases the lead and everything about them in one
 * go (erase_contact, admins only). Quotes and statements are deleted only
 * when asked; otherwise they're kept for the business's records and
 * unlinked. Logged in the activity log by the database.
 */
export async function deleteCustomer(input: {
  contactId: string;
  deleteQuotes: boolean;
  deleteStatements: boolean;
}): Promise<ActionResult> {
  await requireAdmin();

  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: DELETE_ERROR_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("erase_contact", {
    p_contact_id: parsed.data.contactId,
    p_delete_quotes: parsed.data.deleteQuotes,
    p_delete_statements: parsed.data.deleteStatements,
  });

  if (error) {
    logError("deleteCustomer failed", error, { contactId: parsed.data.contactId });
    return { ok: false, error: DELETE_ERROR_MESSAGE };
  }

  const outcome = toEraseOutcome(data);
  if (!outcome) return { ok: false, error: "That customer was already deleted." };

  await deleteErasedFiles(outcome.storageKeys);

  revalidatePath("/admin/crm");
  revalidatePath("/admin/quotes");
  revalidatePath("/admin/soa");
  revalidatePath("/admin/vouchers");
  revalidatePath("/admin/crm/messenger");
  return { ok: true };
}

const retentionSchema = z.union([
  z.null(),
  z.number().refine((n) => (RETENTION_CHOICES as readonly number[]).includes(n)),
]);

/** Settings -> Data Clean-up: months a Lost lead is kept, or null for off. */
export async function updateLeadRetention(months: number | null): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = retentionSchema.safeParse(months);
  if (!parsed.success) return { ok: false, error: SETTINGS_ERROR_MESSAGE };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("privacy_settings")
    .update({
      lost_lead_retention_months: parsed.data,
      updated_at: new Date().toISOString(),
      updated_by_name: profile.name,
    })
    .eq("id", true)
    .select("id");

  if (error || !data || data.length === 0) {
    logError("updateLeadRetention failed", error);
    return { ok: false, error: SETTINGS_ERROR_MESSAGE };
  }

  revalidatePath("/admin/data-cleanup");
  return { ok: true };
}
