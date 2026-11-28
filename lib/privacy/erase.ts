import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { deletePrivateObject } from "@/lib/storage/r2-private";
import { logError } from "@/lib/log";

/**
 * Erasing a customer (supabase/migrations/20261129120000_customer_privacy.sql).
 * The database removes the rows in one transaction and hands back the
 * private files to remove; this deletes those from R2 afterwards. A file
 * that can't be deleted is logged by its storage key (never a name) so it
 * can be removed by hand.
 */

export type EraseCounts = {
  inquiries: number;
  messages: number;
  contact_logs: number;
  documents: number;
  quotes_deleted: number;
  quotes_kept: number;
  statements_deleted: number;
  statements_kept: number;
};

export type EraseOutcome = { counts: EraseCounts; storageKeys: string[] };

type Supabase = SupabaseClient;

export function toEraseOutcome(value: unknown): EraseOutcome | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { counts?: Partial<EraseCounts>; storage_keys?: unknown };
  const n = (key: keyof EraseCounts) => Number(raw.counts?.[key] ?? 0);
  return {
    counts: {
      inquiries: n("inquiries"),
      messages: n("messages"),
      contact_logs: n("contact_logs"),
      documents: n("documents"),
      quotes_deleted: n("quotes_deleted"),
      quotes_kept: n("quotes_kept"),
      statements_deleted: n("statements_deleted"),
      statements_kept: n("statements_kept"),
    },
    storageKeys: Array.isArray(raw.storage_keys)
      ? raw.storage_keys.filter((key): key is string => typeof key === "string")
      : [],
  };
}

/** Deletes the files of an erased customer. Never throws. */
export async function deleteErasedFiles(storageKeys: string[]): Promise<number> {
  let failed = 0;
  await Promise.all(
    storageKeys.map((key) =>
      deletePrivateObject(key).catch((err) => {
        failed++;
        logError("Orphaned private object after erasing a customer", err, { storageKey: key });
      })
    )
  );
  return failed;
}

/** How many months a Lost lead is kept; null = automatic clean-up off. */
export const RETENTION_CHOICES = [6, 12, 18, 24, 36] as const;

const CLEANUP_BATCH = 200;

export type CleanupResult = {
  retentionMonths: number | null;
  erased: number;
  failed: number;
  filesFailed: number;
};

/**
 * The daily clean-up (app/api/cron/lead-cleanup). Erases Lost leads with
 * nothing new for the chosen number of months, oldest first, up to 200 a
 * run. Quotes and statements are kept (unlinked), as payment records.
 * Needs the service-role client.
 */
export async function runLeadCleanup(service: Supabase): Promise<CleanupResult> {
  const { data: settings, error: settingsError } = await service
    .from("privacy_settings")
    .select("lost_lead_retention_months")
    .maybeSingle();
  if (settingsError) throw new Error(`Couldn't read privacy settings: ${settingsError.message}`);

  const retentionMonths = settings?.lost_lead_retention_months ?? null;
  const result: CleanupResult = { retentionMonths, erased: 0, failed: 0, filesFailed: 0 };
  if (retentionMonths === null) return result;

  const { data: ids, error: listError } = await service.rpc("list_cleanup_candidates", {
    p_months: retentionMonths,
    p_limit: CLEANUP_BATCH,
  });
  if (listError) throw new Error(`Couldn't list leads to clean up: ${listError.message}`);

  for (const contactId of ids ?? []) {
    const { data, error } = await service.rpc("erase_contact_as", {
      p_contact_id: contactId,
      p_delete_quotes: false,
      p_delete_statements: false,
      p_actor_id: null,
      p_actor_name: "Automatic clean-up",
      p_action: "auto_cleanup",
    });
    if (error) {
      result.failed++;
      logError("Lead clean-up: erase failed", error, { contactId });
      continue;
    }
    const outcome = toEraseOutcome(data);
    if (!outcome) continue; // Already gone.
    result.erased++;
    result.filesFailed += await deleteErasedFiles(outcome.storageKeys);
  }

  return result;
}
