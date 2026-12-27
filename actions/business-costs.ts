"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import {
  BUSINESS_COSTS_PATH,
  businessCostSchema,
  type BusinessCostValues,
} from "@/lib/business-costs/schema";
import { logError } from "@/lib/log";

const SAVE_ERROR = "Something went wrong saving the cost. Please try again.";
const DELETE_ERROR = "Something went wrong deleting the cost. Please try again.";
const idSchema = z.uuid();

function revalidateCosts() {
  revalidatePath(BUSINESS_COSTS_PATH);
  // The dashboard takes these costs off profit.
  revalidatePath("/admin/dashboard");
}

/** Adds (no id) or changes a business cost. */
export async function saveBusinessCost(
  values: BusinessCostValues,
  id?: string
): Promise<ActionResult> {
  const profile = await requireAdmin();

  const parsed = businessCostSchema.safeParse(values);
  if (!parsed.success || (id !== undefined && !idSchema.safeParse(id).success)) {
    return { ok: false, error: "Some fields are invalid. Please review the form and try again." };
  }

  const row = {
    description: parsed.data.description,
    cost_date: parsed.data.costDate,
    amount: parsed.data.amount,
    updated_at: new Date().toISOString(),
    updated_by: profile.id,
  };

  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("business_costs").update(row).eq("id", id).select("id")
    : await supabase.from("business_costs").insert(row).select("id");

  if (error) {
    logError("saveBusinessCost failed", error);
    return { ok: false, error: SAVE_ERROR };
  }
  if (data.length === 0) {
    return { ok: false, error: "This cost no longer exists. Refresh the page." };
  }

  revalidateCosts();
  return { ok: true };
}

export async function deleteBusinessCost(id: string): Promise<ActionResult> {
  await requireAdmin();
  if (!idSchema.safeParse(id).success) return { ok: false, error: DELETE_ERROR };

  const supabase = await createClient();
  const { error } = await supabase.from("business_costs").delete().eq("id", id);
  if (error) {
    logError("deleteBusinessCost failed", error);
    return { ok: false, error: DELETE_ERROR };
  }

  revalidateCosts();
  return { ok: true };
}
