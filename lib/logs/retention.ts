import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/lib/log";
import { LOG_RETENTION_DAYS } from "@/lib/logs/tabs";

/** The Logs page's tables and the column that dates each row. */
const LOG_TABLES = [
  { table: "activity_log", column: "created_at" },
  { table: "follow_up_runs", column: "started_at" },
  { table: "meta_lead_sync_runs", column: "started_at" },
] as const;

type LogTable = (typeof LOG_TABLES)[number]["table"];

export type LogRetentionResult = {
  deleted: Partial<Record<LogTable, number>>;
  failed: LogTable[];
};

/**
 * Deletes Logs page entries older than LOG_RETENTION_DAYS. Needs the
 * service-role client (no one else may delete log rows). Never throws: each
 * table is cleaned on its own, and a failure is logged and reported.
 *
 * Only these three tables. The Follow-ups tab's "Every follow-up" list reads
 * the messages table, which the CRM also uses (lead timeline, last contact,
 * follow-up steps), so it is not cleaned here.
 */
export async function runLogRetention(service: SupabaseClient): Promise<LogRetentionResult> {
  const cutoff = new Date(Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const result: LogRetentionResult = { deleted: {}, failed: [] };

  for (const { table, column } of LOG_TABLES) {
    const { count, error } = await service
      .from(table)
      .delete({ count: "exact" })
      .lt(column, cutoff);
    if (error) {
      logError("Log retention: delete failed", error, { table });
      result.failed.push(table);
    } else {
      result.deleted[table] = count ?? 0;
    }
  }

  return result;
}
