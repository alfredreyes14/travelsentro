"use server";

import { revalidatePath } from "next/cache";

import { requireModule } from "@/lib/auth/dal";
import { scheduleMetaSync } from "@/lib/meta-sync/schedule";
import {
  isMetaLeadSyncEnabled,
  MetaLeadSyncRunError,
  runMetaLeadSync,
  type MetaLeadSyncResult,
} from "@/lib/meta-leads/run-sync";
import { logError } from "@/lib/log";

export type MetaLeadSyncActionResult =
  | { ok: true; result: MetaLeadSyncResult }
  | { ok: false; error: string; partial?: boolean };

/**
 * The CRM's "Sync Meta leads" button: the same run as the nightly cron, on
 * demand. Production only (see isMetaLeadSyncEnabled); needs Leads Create,
 * since it creates and updates contacts.
 */
export async function syncMetaLeadsNow(): Promise<MetaLeadSyncActionResult> {
  const profile = await requireModule("leads", "create");

  if (!isMetaLeadSyncEnabled()) {
    return { ok: false, error: "Meta lead sync only runs on the live site." };
  }

  try {
    const result = await runMetaLeadSync({
      kind: "manual",
      userId: profile.id,
      userName: profile.name || profile.email,
    });
    // New Meta leads queue their first Conversions API event; send them.
    scheduleMetaSync();
    revalidatePath("/admin/crm", "layout");
    revalidatePath("/admin/logs");
    return { ok: true, result };
  } catch (err) {
    logError("Manual Meta lead sync failed", err);
    revalidatePath("/admin/logs");
    return {
      ok: false,
      error:
        err instanceof MetaLeadSyncRunError
          ? err.message
          : "Couldn't start the sync. Please try again in a few minutes.",
      partial: err instanceof MetaLeadSyncRunError && err.status === "partial",
    };
  }
}
