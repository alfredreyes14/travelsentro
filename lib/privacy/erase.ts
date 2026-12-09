import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { deletePrivateObject, listPrivateObjects } from "@/lib/storage/r2-private";
import { documentKeyPrefix } from "@/lib/crm/documents";
import { logError } from "@/lib/log";

/**
 * Erasing a customer (supabase/migrations/20261129120000_customer_privacy.sql).
 * The database removes the rows (quotes and statements included; confirmed
 * SOAs are kept as sales records without the customer's name) in one
 * transaction and hands back the
 * private files to remove; this deletes those from R2 afterwards. A file
 * that can't be deleted is logged by its storage key (never a name) so it
 * can be removed by hand.
 */

export type EraseCounts = {
  inquiries: number;
  messages: number;
  contact_logs: number;
  documents: number;
  quotes: number;
  statements: number;
  /** Confirmed SOAs kept as sales records, without the customer's name. */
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
      quotes: n("quotes"),
      statements: n("statements"),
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
 * run, the same way as "Delete customer". Needs the service-role client.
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

  // Shown on Settings -> Data Clean-up ("Last lead deleted by the clean-up
  // on ..."). Kept here because the activity log is trimmed.
  if (result.erased > 0) {
    const { error } = await service
      .from("privacy_settings")
      .update({ last_cleanup_erased_at: new Date().toISOString() })
      .eq("id", true);
    if (error) logError("Lead clean-up: couldn't record the run date", error);
  }

  return result;
}

/** Travel documents are kept this many days after the lead's trip end date. */
export const TRAVEL_DOCUMENT_KEEP_DAYS = 30;

export type TravelCleanupResult = { deleted: number; failed: number; orphansDeleted: number };

/**
 * Part of the nightly clean-up: deletes travel documents (passport copies,
 * visa papers) 30 days after the trip end date, then any file left in the
 * documents folder with no record (an upload someone started and never
 * finished), once it's a day old. One activity log entry per lead.
 */
export async function runTravelDocumentCleanup(service: Supabase): Promise<TravelCleanupResult> {
  const result: TravelCleanupResult = { deleted: 0, failed: 0, orphansDeleted: 0 };

  const { data: expired, error } = await service.rpc("list_expired_travel_documents", {
    p_days: TRAVEL_DOCUMENT_KEEP_DAYS,
  });
  if (error) throw new Error(`Couldn't list expired travel documents: ${error.message}`);

  const rows = (expired ?? []) as { id: string; contact_id: string; storage_key: string }[];
  const byContact = new Map<string, typeof rows>();
  for (const row of rows) byContact.set(row.contact_id, [...(byContact.get(row.contact_id) ?? []), row]);

  for (const [contactId, docs] of byContact) {
    const { error: deleteError } = await service
      .from("contact_documents")
      .delete()
      .in("id", docs.map((d) => d.id));
    if (deleteError) {
      result.failed += docs.length;
      logError("Travel document clean-up: delete failed", deleteError, { contactId });
      continue;
    }
    result.deleted += docs.length;
    await deleteErasedFiles(docs.map((d) => d.storage_key));
    const { error: logErr } = await service.from("activity_log").insert({
      actor_id: null,
      actor_name: "Automatic clean-up",
      action: "travel_documents_cleanup",
      contact_ids: [contactId],
      details: { documents: docs.length },
    });
    if (logErr) logError("Activity log write failed", logErr, { action: "travel_documents_cleanup" });
  }

  result.orphansDeleted = await deleteOrphanedDocumentFiles(service);
  return result;
}

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

/** Files under contacts/ with no contact_documents row, older than a day. */
async function deleteOrphanedDocumentFiles(service: Supabase): Promise<number> {
  let objects: { key: string; lastModified: Date }[];
  try {
    // documentKeyPrefix("") is "contacts//"; the folder itself is "contacts/".
    objects = await listPrivateObjects(documentKeyPrefix("").slice(0, -1));
  } catch (err) {
    logError("Orphan sweep: listing files failed", err);
    return 0;
  }
  const old = objects.filter((o) => Date.now() - o.lastModified.getTime() > ORPHAN_AGE_MS);
  if (old.length === 0) return 0;

  const known = new Set<string>();
  for (let i = 0; i < old.length; i += 100) {
    const { data, error } = await service
      .from("contact_documents")
      .select("storage_key")
      .in("storage_key", old.slice(i, i + 100).map((o) => o.key));
    if (error) {
      logError("Orphan sweep: lookup failed", error);
      return 0; // Never delete on a failed lookup.
    }
    for (const row of data ?? []) known.add(row.storage_key);
  }

  const orphans = old.filter((o) => !known.has(o.key)).map((o) => o.key);
  const failed = await deleteErasedFiles(orphans);
  return orphans.length - failed;
}
