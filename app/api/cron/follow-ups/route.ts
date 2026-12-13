import { isCronAuthorized } from "@/lib/cron/authorize";
import { isMetaLeadSyncEnabled } from "@/lib/meta-leads/run-sync";
import { flushMetaOutbox } from "@/lib/meta-sync/flush";
import { syncMessengerChats } from "@/lib/meta-sync/poll";
import {
  isFollowUpAutomationEnabled,
  runFollowUpAutomation,
} from "@/lib/follow-ups/run-automation";
import { finishFollowUpRun, startFollowUpRun } from "@/lib/follow-ups/run-log";
import {
  runPaymentReminders,
  type PaymentReminderRunResult,
} from "@/lib/payment-reminders/run";
import { logError } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Daily customer emails, run by Vercel Cron (vercel.json: 02:00 UTC =
 * 10:00 AM Asia/Manila, so they arrive in business hours). Uses the same
 * CRON_SECRET as the Meta lead sync.
 *
 * 1. SOA payment reminders (lib/payment-reminders/run.ts) go first, so they
 *    get first use of the daily email quota. PAYMENT_REMINDERS_ENABLED=true
 *    turns them on; they show in each SOA's Email history.
 * 2. Lead follow-ups; FOLLOW_UPS_ENABLED=false turns them off. Every
 *    authorized run, skipped ones included, is recorded in follow_up_runs
 *    (admin Logs page, Follow-ups tab).
 */
export const maxDuration = 180;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    logError("Follow-up automation: CRON_SECRET is not set");
    return Response.json({ error: "Not configured" }, { status: 500 });
  }
  if (!isCronAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let supabase: ReturnType<typeof createServiceClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    logError("Follow-up automation failed", err);
    return Response.json({ error: "Run failed" }, { status: 500 });
  }
  // Never stops the follow-ups below.
  const reminders: PaymentReminderRunResult | { error: string } = await runPaymentReminders().catch(
    (err) => {
      logError("Payment reminders failed", err);
      return { error: "Run failed" };
    }
  );

  const runId = await startFollowUpRun(supabase);

  if (!isFollowUpAutomationEnabled()) {
    await finishFollowUpRun(supabase, runId, {
      result: { due: 0, sent: 0, failed: 0, limit: 0, skippedReason: "disabled" },
    });
    return Response.json({ skipped: "FOLLOW_UPS_ENABLED is false", reminders });
  }

  try {
    // Read Messenger first, so a lead who just replied isn't emailed.
    if (isMetaLeadSyncEnabled()) {
      await syncMessengerChats().catch((err) => logError("Messenger sync before follow-ups failed", err));
    }
    const result = await runFollowUpAutomation();
    await finishFollowUpRun(supabase, runId, { result });
    // Sends stage changes queued for Meta (Lost moves, missed jobs).
    const metaSync = await flushMetaOutbox().catch((err) => {
      logError("Meta stage sync failed", err);
      return null;
    });
    const remindersFailed = "error" in reminders || reminders.failed > 0;
    return Response.json(
      { ...result, metaSync, reminders },
      { status: result.failed > 0 || remindersFailed ? 500 : 200 }
    );
  } catch (err) {
    logError("Follow-up automation failed", err);
    await finishFollowUpRun(supabase, runId, { error: err });
    return Response.json({ error: "Run failed", reminders }, { status: 500 });
  }
}
