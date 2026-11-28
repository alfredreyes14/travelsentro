/**
 * Break-glass recovery for two-step login: removes one account's
 * authenticator app(s), so their next sign-in asks them to set one up again.
 *
 * Normally an admin does this from the Users page ("Reset two-step login").
 * Use this script only when no other admin can sign in, for example the
 * only admin lost their phone. Confirm the person's identity first.
 *
 *   npm run reset:two-step-login -- someone@example.com           # show only
 *   npm run reset:two-step-login -- someone@example.com --apply   # remove
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY from .env.local, so it acts on whichever
 * project that file points at (it prints the host first). CLI only: never
 * import it from app code.
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const apply = process.argv.includes("--apply");
const email = process.argv.slice(2).find((arg) => !arg.startsWith("--"))?.toLowerCase();

async function main() {
  if (!url || !key) {
    throw new Error("Needs NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.");
  }
  if (!email) {
    throw new Error("Usage: npm run reset:two-step-login -- someone@example.com [--apply]");
  }
  if (typeof globalThis.WebSocket === "undefined") {
    const { WebSocket } = await import("undici");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).WebSocket = WebSocket;
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  console.log(`Project: ${new URL(url).host}`);

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, role, is_active")
    .eq("email", email)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) {
    console.log("No account with that email.");
    process.exit(1);
  }

  const { data, error } = await supabase.auth.admin.mfa.listFactors({ userId: profile.id });
  if (error) throw error;
  console.log(
    `Account: ${profile.role}, ${profile.is_active ? "active" : "inactive"}, ${data.factors.length} authenticator factor(s).`
  );

  if (!apply) {
    console.log("Nothing changed. Re-run with --apply to remove them.");
    return;
  }
  for (const factor of data.factors) {
    const { error: deleteError } = await supabase.auth.admin.mfa.deleteFactor({
      id: factor.id,
      userId: profile.id,
    });
    if (deleteError) throw deleteError;
  }
  console.log(`Removed ${data.factors.length}. They'll set up a new authenticator app at their next sign-in.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
