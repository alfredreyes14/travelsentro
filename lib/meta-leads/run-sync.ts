import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { SITE_URL } from "@/lib/constants";
import { sendInternalNotificationEmailsBatch } from "@/lib/crm/notify-staff";
import { createServiceClient } from "@/lib/supabase/service";

import { describeLeadFailures, describeSyncError } from "./errors";
import { MetaLeadSyncError, syncMetaLeads, type LeadOutcome, type SyncSummary } from "./sync";
import { logError, logInfo, logWarn } from "@/lib/log";

/**
 * One Meta lead sync run, shared by the nightly cron
 * (app/api/cron/meta-leads), the 15-minute check
 * (app/api/cron/messenger-sync) and the CRM's "Sync Meta leads" button
 * (actions/meta-leads.ts).
 *
 * Re-reads the last META_LEADS_LOOKBACK_DAYS (default 7) days of leads and
 * saves the new ones, so no "last synced" state is kept and a missed run is
 * caught up by the next one. The 15-minute check re-reads 1 day; the
 * nightly run catches up anything it missed. For gaps longer than the
 * lookback, run `npm run import:meta-leads`.
 */

const DEFAULT_LOOKBACK_DAYS = 7;
const AUTO_LOOKBACK_DAYS = 1;

// Each alert is one Resend send, and the free tier allows 100/day across
// all email. A large run (e.g. after a long outage) still saves every lead;
// it just stops emailing staff past this count.
const MAX_ALERTS_PER_RUN = 20;

// Keeps one bad run from bloating its log row.
const MAX_LOGGED_LEAD_ERRORS = 50;

export type MetaLeadSyncResult = SyncSummary & {
  lookbackDays: number;
  alertsSkipped: number;
  status: MetaLeadSyncStatus;
  /** Plain-language reason, when status is "partial" or "failed". */
  error: string | null;
};

/**
 * success: every lead pulled was handled.
 * partial: some leads were saved (or already in the CRM), some failed.
 * failed: nothing could be saved -- Meta was unreachable or every lead failed.
 */
export type MetaLeadSyncStatus = "success" | "partial" | "failed";

function statusFor(summary: SyncSummary, hadFailure: boolean): MetaLeadSyncStatus {
  if (!hadFailure) return "success";
  return summary.added + summary.existing > 0 ? "partial" : "failed";
}

/**
 * Who started a run, for the sync log (meta_lead_sync_runs). "auto" is the
 * 15-minute check: it's logged only when it saves a lead or fails, so the
 * log isn't 96 empty runs a day.
 */
export type MetaLeadSyncTrigger =
  | { kind: "cron" }
  | { kind: "auto" }
  | { kind: "manual"; userId: string; userName: string };

type LeadError = { leadgen_id: string; form_name: string | null; error: string };

/**
 * Production only. Staging has its own database, which must stay free of
 * real customer leads, so preview/staging deployments and local dev never
 * sync. Vercel only runs crons on production anyway.
 */
export function isMetaLeadSyncEnabled(): boolean {
  return process.env.VERCEL_ENV === "production";
}

function lookbackDays(trigger: MetaLeadSyncTrigger): number {
  if (trigger.kind === "auto") return AUTO_LOOKBACK_DAYS;
  const days = Number(process.env.META_LEADS_LOOKBACK_DAYS);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_LOOKBACK_DAYS;
}

/** One staff alert per new lead, sent together. Never throws. */
async function notifyStaff(outcomes: LeadOutcome[]): Promise<void> {
  await sendInternalNotificationEmailsBatch(
    outcomes.map(({ parsed, formName, contactId }) => {
      const source = `Meta lead ad${formName ? ` (${formName})` : ""}`;
      return {
        name: parsed.name ?? "Facebook lead",
        email: parsed.email ?? "",
        phone: parsed.phone ?? "",
        message: parsed.message ? `${source}\n\n${parsed.message}` : source,
        crmUrl: `${SITE_URL}/admin/crm/${contactId}`,
      };
    })
  );
}

/** Inserts the 'running' log row. Logging never blocks the sync itself. */
async function startLog(
  supabase: SupabaseClient,
  trigger: MetaLeadSyncTrigger,
  days: number,
  startedAt?: Date
): Promise<string | null> {
  const { data, error } = await supabase
    .from("meta_lead_sync_runs")
    .insert({
      ...(startedAt ? { started_at: startedAt.toISOString() } : {}),
      trigger: trigger.kind,
      triggered_by: trigger.kind === "manual" ? trigger.userId : null,
      triggered_by_name: trigger.kind === "manual" ? trigger.userName : null,
      lookback_days: days,
    })
    .select("id")
    .single();
  if (error || !data) {
    logError("Meta lead sync: couldn't write the sync log", error);
    return null;
  }
  return (data as { id: string }).id;
}

async function finishLog(
  supabase: SupabaseClient,
  runId: string | null,
  fields: {
    status: MetaLeadSyncStatus;
    summary: SyncSummary;
    error?: string | null;
    errorDetail?: string | null;
    leadErrors: LeadError[];
  }
): Promise<void> {
  if (!runId) return;
  const { summary } = fields;
  const { error } = await supabase
    .from("meta_lead_sync_runs")
    .update({
      status: fields.status,
      finished_at: new Date().toISOString(),
      // A run that failed before listing the forms never learned how many there are.
      forms: fields.status !== "success" && summary.forms === 0 ? null : summary.forms,
      pulled: summary.pulled,
      added: summary.added,
      existing: summary.existing,
      no_contact: summary.noContact,
      failed: summary.failed,
      error: fields.error ?? null,
      error_detail: fields.errorDetail ?? null,
      lead_errors: fields.leadErrors.slice(0, MAX_LOGGED_LEAD_ERRORS),
    })
    .eq("id", runId);
  if (error) {
    logError("Meta lead sync: couldn't update the sync log", error, { runId });
  }
}

/**
 * Runs the sync and records it in meta_lead_sync_runs. A run where some
 * leads couldn't be saved resolves with status "partial" or "failed"; one
 * that stopped part-way (Meta unreachable) rejects, with the reason already
 * logged. Either way
 * the thrown/returned error is written for staff (see ./errors).
 */
export async function runMetaLeadSync(
  trigger: MetaLeadSyncTrigger
): Promise<MetaLeadSyncResult> {
  if (!isMetaLeadSyncEnabled()) {
    throw new Error("Meta lead sync only runs on the production deployment");
  }

  const days = lookbackDays(trigger);
  const startedAt = new Date();
  const since = new Date(startedAt.getTime() - days * 24 * 60 * 60 * 1000);
  const supabase = createServiceClient();
  // The 15-minute check writes its log row at the end, and only if needed.
  const quiet = trigger.kind === "auto";
  let runId = quiet ? null : await startLog(supabase, trigger, days);
  const logIfQuiet = async (notable: boolean) => {
    if (quiet && notable) runId = await startLog(supabase, trigger, days, startedAt);
  };
  const added: LeadOutcome[] = [];
  const leadErrors: LeadError[] = [];

  let summary: SyncSummary;
  try {
    summary = await syncMetaLeads({
      supabase,
      since,
      onLead: (outcome) => {
        if (outcome.status === "added") added.push(outcome);
        if (outcome.status === "failed") {
          leadErrors.push({
            leadgen_id: outcome.parsed.leadgenId,
            form_name: outcome.formName,
            error: outcome.error ?? "unknown error",
          });
          logError("Meta lead save failed", outcome.error, {
            leadgenId: outcome.parsed.leadgenId,
          });
        }
      },
    });
  } catch (err) {
    const described = describeSyncError(err);
    const partialSummary =
      err instanceof MetaLeadSyncError
        ? err.summary
        : { forms: 0, pulled: 0, added: 0, existing: 0, noContact: 0, failed: 0 };
    const status = partialSummary.added + partialSummary.existing > 0 ? "partial" : "failed";
    await logIfQuiet(true);
    await finishLog(supabase, runId, {
      status,
      summary: partialSummary,
      error: described.message,
      errorDetail: described.detail,
      leadErrors,
    });
    throw new MetaLeadSyncRunError(described.message, status, err);
  }

  const described = leadErrors.length > 0 ? describeLeadFailures(leadErrors, summary.pulled) : null;
  const status = statusFor(summary, described !== null);
  // Logged before the staff emails, so a slow email can't leave the run
  // looking unfinished.
  await logIfQuiet(status !== "success" || summary.added > 0);
  await finishLog(supabase, runId, {
    status,
    summary,
    error: described?.message,
    errorDetail: described?.detail,
    leadErrors,
  });

  await notifyStaff(added.slice(0, MAX_ALERTS_PER_RUN));
  const alertsSkipped = Math.max(0, added.length - MAX_ALERTS_PER_RUN);
  if (alertsSkipped > 0) {
    logWarn("Meta lead sync: new leads saved without a staff email", { alertsSkipped });
  }

  const result: MetaLeadSyncResult = {
    ...summary,
    lookbackDays: days,
    alertsSkipped,
    status,
    error: described?.message ?? null,
  };
  logInfo("Meta lead sync", result);
  return result;
}

/** A run that stopped part-way; `message` is written for staff. */
export class MetaLeadSyncRunError extends Error {
  constructor(
    message: string,
    /** "partial" when some leads were saved before it stopped. */
    readonly status: Exclude<MetaLeadSyncStatus, "success">,
    readonly cause: unknown
  ) {
    super(message);
    this.name = "MetaLeadSyncRunError";
  }
}
