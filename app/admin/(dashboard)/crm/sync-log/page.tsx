import { redirect } from "next/navigation";

import { logsHrefFromSearchParams } from "@/lib/logs/tabs";

/** Moved to the Meta Lead Sync tab of the Logs page (/admin/logs). Kept so old links and bookmarks still work. */
export default async function Redirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(logsHrefFromSearchParams("meta-sync", await searchParams));
}
