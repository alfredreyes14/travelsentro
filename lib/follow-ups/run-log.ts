import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, redact } from "@/lib/log";

import type { FollowUpRunResult } from "./run-automation";

/**
 * The follow_up_runs history: one row per daily automatic run, read by the
 * admin Follow-up Log page. Best-effort: a failed write is logged and never
 * stops the run.
 */

const MAX_ERROR_LENGTH = 500;

export async function startFollowUpRun(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase
    .from("follow_up_runs")
    .insert({ status: "running" })
    .select("id")
    .single();
  if (error) {
    logError("Follow-up run log: start failed", error);
    return null;
  }
  return data.id as string;
}

export async function finishFollowUpRun(
  supabase: SupabaseClient,
  runId: string | null,
  outcome: { result: FollowUpRunResult } | { error: unknown }
): Promise<void> {
  if (!runId) return;

  let fields: Record<string, unknown>;
  if ("error" in outcome) {
    const message =
      outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
    fields = { status: "failed", error: redact(message).slice(0, MAX_ERROR_LENGTH) };
  } else {
    const r = outcome.result;
    fields = {
      status: r.skippedReason
        ? "skipped"
        : r.failed === 0
          ? "success"
          : r.sent === 0
            ? "failed"
            : "partial",
      due: r.due,
      sent: r.sent,
      failed: r.failed,
      daily_limit: r.limit,
      skipped_reason: r.skippedReason ?? null,
    };
  }

  const { error } = await supabase
    .from("follow_up_runs")
    .update({ ...fields, finished_at: new Date().toISOString() })
    .eq("id", runId);
  if (error) logError("Follow-up run log: finish failed", error, { runId });
}
