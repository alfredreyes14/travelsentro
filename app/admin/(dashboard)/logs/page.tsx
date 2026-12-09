import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getProfile } from "@/lib/auth/dal";
import { PageHeader } from "@/components/admin/page-header";
import { ActivityLogView } from "@/components/admin/logs/activity-log-view";
import { FollowUpLogView } from "@/components/admin/logs/follow-up-log-view";
import { MetaSyncLogView } from "@/components/admin/logs/meta-sync-log-view";
import {
  LOG_TABS,
  LOG_TAB_LABELS,
  canViewLogTab,
  isLogTab,
  logsHref,
} from "@/lib/logs/tabs";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Logs | TravelSentro Admin",
};

// Covers the "Sync Meta leads" Server Action on the Meta Lead Sync tab (same
// limit as the cron route).
export const maxDuration = 60;

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Every admin log in one place: the Activity Log, the Follow-up Log and the
 * Meta Lead Sync Log, one tab each. A tab shows only to accounts that could
 * open that log before (admins for Activity and Follow-ups, Leads View for
 * Meta Lead Sync); RLS enforces the same rules on the data.
 */
export default async function LogsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const profile = await getProfile();
  const params = await searchParams;

  const tabs = LOG_TABS.filter((tab) => canViewLogTab(profile, tab));
  if (tabs.length === 0) redirect("/admin/forbidden");

  const requested = first(params.tab);
  const tab = isLogTab(requested) ? requested : tabs[0];
  if (!tabs.includes(tab)) redirect("/admin/forbidden");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Logs" description="Activity, follow-ups and Meta lead syncs, in one place." />

      <nav aria-label="Logs" className="flex flex-wrap gap-1 border-b">
        {tabs.map((t) => (
          <Link
            key={t}
            href={logsHref(t)}
            aria-current={t === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
              t === tab
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {LOG_TAB_LABELS[t]}
          </Link>
        ))}
      </nav>

      {tab === "activity" ? (
        <ActivityLogView params={{ action: first(params.action), page: first(params.page) }} />
      ) : tab === "follow-ups" ? (
        <FollowUpLogView
          params={{
            view: first(params.view),
            status: first(params.status),
            channel: first(params.channel),
            sender: first(params.sender),
            page: first(params.page),
          }}
        />
      ) : (
        <MetaSyncLogView profile={profile} />
      )}
    </div>
  );
}
