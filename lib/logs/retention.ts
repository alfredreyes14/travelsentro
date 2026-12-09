import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/lib/log";
import { ACTIVITY_LOG_RETENTION_DAYS, RUN_LOG_RETENTION_DAYS } from "@/lib/logs/tabs";

/** The Logs page's tables, the column that dates each row, and how long rows are kept. */
const LOG_TABLES = [
  { table: "activity_log", column: "created_at", days: ACTIVITY_LOG_RETENTION_DAYS },
  { table: "follow_up_runs", column: "started_at", days: RUN_LOG_RETENTION_DAYS },
  { table: "meta_lead_sync_runs", column: "started_at", days: RUN_LOG_RETENTION_DAYS },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

type LogTable = (typeof LOG_TABLES)[number]["table"];

export type LogRetentionResult = {
  deleted: Partial<Record<LogTable, number>>;
  failed: LogTable[];
};

/**
 * Deletes Logs page entries older than their table's retention period. Needs the
 * service-role client (no one else may delete log rows). Never throws: each
 * table is cleaned on its own, and a failure is logged and reported.
 *
 * Only these three tables. The Follow-ups tab's "Every follow-up" list reads
 * the messages table, which the CRM also uses (lead timeline, last contact,
 * follow-up steps), so it is never deleted: the list hides old cycles instead
 * (FOLLOW_UP_LOG_VISIBLE_DAYS).
 */
export async function runLogRetention(service: SupabaseClient): Promise<LogRetentionResult> {
  const result: LogRetentionResult = { deleted: {}, failed: [] };

  for (const { table, column, days } of LOG_TABLES) {
    const cutoff = new Date(Date.now() - days * DAY_MS).toISOString();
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
