import { isCronAuthorized } from "@/lib/cron/authorize";
import { runLogRetention } from "@/lib/logs/retention";
import { runLeadCleanup, runTravelDocumentCleanup } from "@/lib/privacy/erase";
import { createServiceClient } from "@/lib/supabase/service";
import { logError } from "@/lib/log";

/**
 * Nightly clean-up, run by Vercel Cron (vercel.json: 18:23 UTC = 2:23 AM
 * Asia/Manila):
 *   - old Lost leads, once an admin picks a period on Settings -> Data
 *     Clean-up (privacy_settings.lost_lead_retention_months);
 *   - travel documents 30 days after the lead's trip end date, and
 *     unfinished uploads left in storage;
 *   - Logs page entries (activity, follow-up runs, Meta lead syncs) older
 *     than 30 days.
 */
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    logError("Lead clean-up: CRON_SECRET is not set");
    return Response.json({ error: "Not configured" }, { status: 500 });
  }
  if (!isCronAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const service = createServiceClient();
    // First, and never throws: old logs go even if a later step fails.
    const logs = await runLogRetention(service);
    const result = await runLeadCleanup(service);
    const travelDocuments = await runTravelDocumentCleanup(service);
    const failed = result.failed > 0 || travelDocuments.failed > 0 || logs.failed.length > 0;
    return Response.json({ ...result, travelDocuments, logs }, { status: failed ? 500 : 200 });
  } catch (err) {
    logError("Lead clean-up failed", err);
    return Response.json({ error: "Run failed" }, { status: 500 });
  }
}
