import { isCronAuthorized } from "@/lib/cron/authorize";
import { runLeadCleanup } from "@/lib/privacy/erase";
import { createServiceClient } from "@/lib/supabase/service";
import { logError } from "@/lib/log";

/**
 * Daily clean-up of old Lost leads, run by Vercel Cron (vercel.json: 18:23
 * UTC = 2:23 AM Asia/Manila). Does nothing until an admin picks a period on
 * Settings -> Data Clean-up (privacy_settings.lost_lead_retention_months).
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
    const result = await runLeadCleanup(createServiceClient());
    return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
  } catch (err) {
    logError("Lead clean-up failed", err);
    return Response.json({ error: "Run failed" }, { status: 500 });
  }
}
