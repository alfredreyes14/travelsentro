/** The tabs of the admin Logs page (/admin/logs). Admins only. */
export const LOGS_PATH = "/admin/logs";

/**
 * How long Logs page entries are kept, in days. The nightly clean-up
 * (lib/logs/retention.ts) deletes older ones. Written down in
 * docs/data-retention-policy.md and the public privacy policy: keep all
 * three in sync.
 */
export const ACTIVITY_LOG_RETENTION_DAYS = 180;
/** Daily follow-up runs and Meta lead syncs. */
export const RUN_LOG_RETENTION_DAYS = 30;
/**
 * "Every follow-up" hides a lead's follow-ups once the newest is this old.
 * Hidden only: the messages are lead history and are never deleted here.
 */
export const FOLLOW_UP_LOG_VISIBLE_DAYS = 30;

/**
 * The oldest "newest follow-up" a lead can have and still show in "Every
 * follow-up". Older means its cycle is over: the longest gap between two
 * follow-up steps is 10 days.
 */
export function followUpLogVisibleSince(): string {
  return new Date(Date.now() - FOLLOW_UP_LOG_VISIBLE_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export const LOG_TABS = ["activity", "follow-ups", "meta-sync"] as const;

export type LogTab = (typeof LOG_TABS)[number];

export const LOG_TAB_LABELS: Record<LogTab, string> = {
  activity: "Activity",
  "follow-ups": "Follow-ups",
  "meta-sync": "Meta Lead Sync",
};

export function isLogTab(value: unknown): value is LogTab {
  return typeof value === "string" && (LOG_TABS as readonly string[]).includes(value);
}

/** A link to one tab, with that tab's own filters. */
export function logsHref(tab: LogTab, params?: URLSearchParams): string {
  const query = new URLSearchParams({ tab });
  params?.forEach((value, key) => {
    if (key !== "tab") query.set(key, value);
  });
  return `${LOGS_PATH}?${query.toString()}`;
}

/** For the old per-log URLs: the same tab, with the filters carried over. */
export function logsHrefFromSearchParams(
  tab: LogTab,
  searchParams: Record<string, string | string[] | undefined>
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    const v = Array.isArray(value) ? value[0] : value;
    if (v !== undefined) params.set(key, v);
  }
  return logsHref(tab, params);
}
