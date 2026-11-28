/**
 * One-off: blocks sign-in for every account that is already deactivated.
 *
 * deactivateAccount() (actions/users.ts) now bans the login as well as
 * flipping profiles.is_active. Accounts deactivated before that change are
 * only flagged inactive, so they can still sign in (they see no data). Run
 * this once per Supabase project to ban them too. Safe to re-run.
 *
 *   npm run ban:inactive-accounts            # list only, changes nothing
 *   npm run ban:inactive-accounts -- --apply # ban them
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY from .env.local, so it acts on whichever
 * project that file points at. CLI only: never import it from app code.
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../types/database";

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const apply = process.argv.includes("--apply");

async function main() {
  if (!url || !key) {
    throw new Error("Needs NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.");
  }
  if (typeof globalThis.WebSocket === "undefined") {
    const { WebSocket } = await import("undici");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).WebSocket = WebSocket;
  }

  const supabase = createClient<Database>(url, key, { auth: { persistSession: false } });
  const { data: inactive, error } = await supabase
    .from("profiles")
    .select("id, email")
    .eq("is_active", false);
  if (error) throw error;

  console.log(`Project: ${new URL(url).host}`);
  console.log(`${inactive.length} deactivated account(s).`);
  if (!apply) {
    for (const p of inactive) console.log(`  would ban ${p.email}`);
    console.log("Nothing changed. Re-run with --apply to ban them.");
    return;
  }

  let failed = 0;
  for (const p of inactive) {
    const { error: banError } = await supabase.auth.admin.updateUserById(p.id, {
      ban_duration: "876000h",
    });
    if (banError) {
      failed++;
      console.error(`  FAILED ${p.email}: ${banError.message}`);
    } else {
      console.log(`  banned ${p.email}`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
