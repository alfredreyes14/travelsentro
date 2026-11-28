import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/lib/log";
import type { Json } from "@/types/database";
import type { LoggedAction } from "@/lib/privacy/activity-actions";

/**
 * The activity log (admin-only, Settings -> Activity Log). Entries hold
 * contact IDs and counts, never a name, email or phone number.
 *
 * Deletions and the automatic clean-up are logged by the database inside
 * erase_contact itself; everything else goes through log_activity(), which
 * stamps the signed-in caller as the actor.
 */

/**
 * Records an action with the caller's own Supabase client. A failure is
 * logged, never thrown: the log must not stop staff from working.
 */
export async function logActivity(
  supabase: SupabaseClient,
  action: LoggedAction,
  contactIds: string[],
  details: Record<string, Json> = {}
): Promise<void> {
  const { error } = await supabase.rpc("log_activity", {
    p_action: action,
    p_contact_ids: contactIds,
    p_details: details,
  });
  if (error) logError("Activity log write failed", error, { action });
}
