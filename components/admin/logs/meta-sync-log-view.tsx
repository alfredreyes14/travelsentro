import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import {
  MetaLeadSyncLog,
  type SyncRunItem,
  type SyncRunStatus,
} from "@/components/admin/meta-lead-sync-log";
import { isMetaLeadSyncEnabled } from "@/lib/meta-leads/run-sync";
import { logError } from "@/lib/log";
import type { Profile } from "@/lib/auth/dal";
import { logsHref } from "@/lib/logs/tabs";
import { LogPagination, toPage } from "./log-pagination";

const PAGE_SIZE = 25;

// A run gets at most 60 s (maxDuration). One still 'running' well past that
// was killed before it could record its result.
const STALE_RUN_MS = 5 * 60 * 1000;

function toStatus(status: string, startedAt: string, now: number): SyncRunStatus {
  if (status === "success" || status === "partial" || status === "failed") return status;
  return now - new Date(startedAt).getTime() > STALE_RUN_MS ? "timed_out" : "running";
}

/**
 * The Logs page's Meta Lead Sync tab: nightly cron, 15-minute check, "Sync
 * Meta leads" button. Admins only (checked by the Logs page).
 */
export async function MetaSyncLogView({
  profile,
  params,
}: {
  profile: Profile;
  params: { page?: string };
}) {
  const page = toPage(params.page);
  const supabase = await createClient();

  const { data, count, error } = await supabase
    .from("meta_lead_sync_runs")
    .select(
      "id, trigger, triggered_by_name, status, started_at, finished_at, lookback_days, forms, pulled, added, existing, no_contact, failed, error, error_detail, lead_errors",
      { count: "exact" }
    )
    .order("started_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  if (error) {
    logError("Failed to load the Meta lead sync log", error);
  }

  const now = new Date().getTime();
  const runs: SyncRunItem[] = (data ?? []).map((run) => ({
    id: run.id,
    trigger: run.trigger === "manual" || run.trigger === "auto" ? run.trigger : "cron",
    triggeredByName: run.triggered_by_name,
    status: toStatus(run.status, run.started_at, now),
    startedAt: run.started_at,
    finishedAt: run.finished_at,
    lookbackDays: run.lookback_days,
    forms: run.forms,
    pulled: run.pulled,
    added: run.added,
    existing: run.existing,
    noContact: run.no_contact,
    failed: run.failed,
    error: run.error,
    errorDetail: run.error_detail,
    leadErrors: Array.isArray(run.lead_errors)
      ? (run.lead_errors as { leadgen_id?: string; form_name?: string | null; error?: string }[]).map(
          (leadError) => ({
            leadgenId: leadError.leadgen_id ?? "",
            formName: leadError.form_name ?? null,
            error: leadError.error ?? "",
          })
        )
      : [],
  }));

  return (
    <>
      <MetaLeadSyncLog
        runs={runs}
        loadError={error ? "Couldn't load the sync log. Please refresh the page." : null}
        canSync={can(profile, "leads", "create")}
        syncEnabled={isMetaLeadSyncEnabled()}
      />
      <LogPagination
        page={page}
        total={count ?? 0}
        pageSize={PAGE_SIZE}
        noun="syncs"
        hrefFor={(p) => logsHref("meta-sync", new URLSearchParams(p > 1 ? { page: String(p) } : {}))}
      />
    </>
  );
}
