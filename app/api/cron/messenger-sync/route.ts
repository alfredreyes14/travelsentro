import { isCronAuthorized } from "@/lib/cron/authorize";
import { isMetaLeadSyncEnabled, runMetaLeadSync } from "@/lib/meta-leads/run-sync";
import { flushMetaOutbox } from "@/lib/meta-sync/flush";
import { syncMessengerChats } from "@/lib/meta-sync/poll";
import { createServiceClient } from "@/lib/supabase/service";
import { logError } from "@/lib/log";

/**
 * Every 15 minutes, run by Vercel Cron (vercel.json; needs Vercel Pro --
 * Hobby allows only daily crons). Same CRON_SECRET as the other crons;
 * production only, so the staging database never receives real customers'
 * leads or chats.
 *
 * 1. Pulls new Meta ad leads (last day; the nightly cron re-checks 7).
 *    First, so a lead form's Messenger message read in step 2 finds its
 *    lead already in the CRM.
 * 2. Reads new Messenger messages into the CRM (lib/meta-sync/poll.ts).
 * 3. Forgets the hashed contact details of chats that waited 14 days for
 *    a lead (supabase/migrations/20261210120000_link_chats_to_late_leads).
 * 4. Sends the stage changes to Meta Ads.
 *
 * A failed lead pull doesn't stop the chat read.
 */
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!isMetaLeadSyncEnabled()) {
    return Response.json({ error: "Messenger sync only runs on the production deployment" }, { status: 403 });
  }
  if (!process.env.CRON_SECRET) {
    logError("Messenger sync: CRON_SECRET is not set");
    return Response.json({ error: "Not configured" }, { status: 500 });
  }
  if (!isCronAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let leads: { status: string; added: number } | { error: string };
  try {
    const result = await runMetaLeadSync({ kind: "auto" });
    leads = { status: result.status, added: result.added };
  } catch (err) {
    // Already recorded in the sync log (meta_lead_sync_runs) when it got that far.
    logError("Meta lead check failed", err);
    leads = { error: "Lead pull failed" };
  }
  const leadsOk = !("error" in leads) && leads.status === "success";

  try {
    const result = await syncMessengerChats();
    const { error: forgetError } = await createServiceClient().rpc("forget_old_chat_contact_keys");
    if (forgetError) logError("Couldn't clear old chat contact keys", forgetError);
    // New leads and stage moves queue Meta Ads events; send them now.
    await flushMetaOutbox().catch((err) => logError("Meta stage sync failed", err));
    return Response.json({ ...result, leads }, { status: result.errors > 0 || !leadsOk ? 500 : 200 });
  } catch (err) {
    logError("Messenger sync failed", err);
    return Response.json({ error: "Sync failed", leads }, { status: 500 });
  }
}
