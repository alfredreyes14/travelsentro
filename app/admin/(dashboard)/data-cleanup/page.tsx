import type { Metadata } from "next";
import Link from "next/link";
import { format } from "date-fns";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { PageHeader } from "@/components/admin/page-header";
import { LeadRetentionForm } from "@/components/admin/lead-retention-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RETENTION_CHOICES } from "@/lib/privacy/erase";
import { logError } from "@/lib/log";
import { LOG_RETENTION_DAYS } from "@/lib/logs/tabs";

export const metadata: Metadata = {
  title: "Data Clean-up | TravelSentro Admin",
};

// Counts above this read as "1000+": the nightly run removes 200 at most.
const PREVIEW_LIMIT = 1000;

/**
 * How long Lost leads are kept before the nightly clean-up
 * (app/api/cron/lead-cleanup) deletes them. Off until an admin picks a
 * period. Admins only.
 */
export default async function DataCleanupPage() {
  await requireAdminOrRedirect();

  const supabase = await createClient();
  const [settingsResult, lastRunResult] = await Promise.all([
    supabase
      .from("privacy_settings")
      .select("lost_lead_retention_months, updated_at, updated_by_name")
      .maybeSingle(),
    supabase
      .from("activity_log")
      .select("created_at")
      .eq("action", "auto_cleanup")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (settingsResult.error) logError("Failed to load privacy settings", settingsResult.error);
  if (lastRunResult.error) logError("Failed to load the last clean-up", lastRunResult.error);

  // The preview uses the same query as the nightly job. list_cleanup_candidates
  // is service-role only; this page is admin-only (checked above).
  const service = createServiceClient();
  const candidates: Record<number, number> = {};
  await Promise.all(
    RETENTION_CHOICES.map(async (months) => {
      const { data, error } = await service.rpc("list_cleanup_candidates", {
        p_months: months,
        p_limit: PREVIEW_LIMIT,
      });
      if (error) logError("Failed to preview the clean-up", error, { months });
      candidates[months] = Array.isArray(data) ? data.length : 0;
    })
  );

  const settings = settingsResult.data;
  const current = settings?.lost_lead_retention_months ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Data Clean-up"
        description="Keep less customer data: old Lost leads can be deleted automatically."
      />

      <Card>
        <CardHeader>
          <CardTitle>Lost leads</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6 text-sm">
          <ul className="list-disc pl-5 text-muted-foreground [&>li]:mt-1">
            <li>
              Each night at 2:23 AM, leads in <span className="font-semibold">Lost</span> are
              deleted once they&apos;ve been Lost, with no new inquiry, email, SMS, logged contact or
              Messenger message, for the period you choose.
            </li>
            <li>
              Deleting works like <span className="font-semibold">Delete customer</span> on a lead:
              everything about them goes, quotes and statements included. Confirmed SOAs (including ones
              later cancelled) are kept as sales records, without the customer&apos;s name.
            </li>
            <li>Up to 200 leads a night. Each one is recorded in the Activity Log.</li>
          </ul>

          <LeadRetentionForm current={current} choices={RETENTION_CHOICES} candidates={candidates} />

          <div className="flex flex-col gap-1 text-muted-foreground">
            {settings?.updated_by_name ? (
              <p>
                Last changed by {settings.updated_by_name} on{" "}
                {format(new Date(settings.updated_at), "MMM d, yyyy")}.
              </p>
            ) : null}
            <p>
              {lastRunResult.data ? (
                <>
                  Last lead deleted by the clean-up on{" "}
                  {format(new Date(lastRunResult.data.created_at), "MMM d, yyyy")}.{" "}
                  <Link href="/admin/logs?tab=activity&action=auto_cleanup" className="text-primary underline underline-offset-2">
                    See all
                  </Link>
                </>
              ) : (
                // The activity log keeps 30 days (lib/logs/retention.ts), so an
                // older run is no longer there to show.
                `The clean-up hasn't deleted any leads in the last ${LOG_RETENTION_DAYS} days.`
              )}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Travel documents</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="list-disc pl-5 text-muted-foreground [&>li]:mt-1">
            <li>
              Passport copies and visa documents on a lead are deleted automatically{" "}
              <span className="font-semibold">30 days after the lead&apos;s trip end date</span>,
              each night at 2:23 AM. Set the date in the lead&apos;s Travel documents section.
            </li>
            <li>
              Use <span className="font-semibold">Request documents</span> on a lead (or on a
              Messenger chat) to send the customer a private upload link, so files never sit in
              Messenger or email.
            </li>
          </ul>
          <div className="flex flex-col gap-1 rounded-lg bg-muted p-4">
            <p className="font-semibold">Monthly: clear chats and mailboxes by hand</p>
            <p className="text-muted-foreground">
              Files customers still send in Messenger, WhatsApp or email stay there, and Facebook
              doesn&apos;t let this system delete them. Once a month, upload any you still need to
              the lead, then delete them from the chat, the mailbox and staff phones.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
