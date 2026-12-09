import { can, isAdmin, type PermissionSubject } from "@/lib/auth/permissions";

/**
 * The tabs of the admin Logs page (/admin/logs). Each tab keeps the access
 * rule its log had as a page of its own.
 */
export const LOGS_PATH = "/admin/logs";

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

export function canViewLogTab(subject: PermissionSubject, tab: LogTab): boolean {
  return tab === "meta-sync" ? can(subject, "leads", "read") : isAdmin(subject);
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
