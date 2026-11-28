"use server";

import { revalidatePath } from "next/cache";
import { createClient as createServiceRoleClient } from "@supabase/supabase-js";

import { requireAdmin } from "@/lib/auth/dal";
import { normalizePermissions } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/action-result";
import type { Database } from "@/types/database";
import { logError } from "@/lib/log";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";

/**
 * Node 20 has no native global WebSocket (added in Node 22); @supabase/supabase-js
 * always constructs a RealtimeClient, which requires one even though this
 * action never uses realtime features. Polyfill from `undici` (already
 * present via Next.js's dependency tree), matching scripts/seed-admin.ts's
 * existing safeguard for the exact same client construction.
 */
async function ensureWebSocketPolyfill() {
  if (typeof globalThis.WebSocket === "undefined") {
    const { WebSocket } = await import("undici");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).WebSocket = WebSocket;
  }
}

function createAdminAuthClient() {
  const SUPABASE_URL =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;

  // Service-role client -- constructed only inside this server-only module,
  // never imported into any "use client" module or exported (T-02-13),
  // matching scripts/seed-admin.ts's existing safeguard.
  return createServiceRoleClient<Database>(
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } }
  );
}

type AccountInput = {
  name: string;
  role: "admin" | "staff";
  /** Per-module grid from the account form; see lib/auth/permissions.ts. */
  permissions: unknown;
};

/**
 * Admins bypass every check (lib/auth/permissions.ts), so they store none;
 * staff store exactly the granted actions, with View implied by the others.
 */
function storedPermissions(values: AccountInput) {
  return values.role === "admin" ? {} : normalizePermissions(values.permissions);
}

export async function createAccount(
  values: AccountInput & { email: string; password: string }
): Promise<ActionResult> {
  // AUTH-05 — gate independent of D-13's nav hiding.
  await requireAdmin();

  await ensureWebSocketPolyfill();

  const serviceRoleClient = createAdminAuthClient();
  if (!serviceRoleClient) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const { data: created, error: createError } =
    await serviceRoleClient.auth.admin.createUser({
      email: values.email,
      password: values.password,
      email_confirm: true,
    });

  if (createError || !created.user) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  // The on_auth_user_created trigger already auto-created an inactive
  // Staff/no-permissions profiles row for this user (new accounts start
  // inactive so a self-made sign-up can't read CRM data) -- activate it and
  // apply the admin-chosen name/role/permissions via the calling Admin's own
  // RLS-scoped session (the 02-01 profiles UPDATE policy permits this since
  // the caller is role='admin').
  const supabase = await createClient();
  const { error: updateError } = await supabase
    .from("profiles")
    .update({
      name: values.name,
      role: values.role,
      is_active: true,
      permissions: storedPermissions(values),
    })
    .eq("id", created.user.id);

  if (updateError) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

export async function updateAccount(
  id: string,
  values: AccountInput
): Promise<ActionResult> {
  // T-02-14 — requireAdmin() here, and the profiles UPDATE RLS policy
  // (admin-only, no self-referential clause) independently rejects any
  // non-admin write at the database layer regardless of this check.
  const caller = await requireAdmin();

  // AUTH-03 — reject self-demotion unconditionally, regardless of how many
  // other admins exist, mirroring deactivateAccount()'s T-02-40 self-check.
  // Without this, an ordinary "Edit Account" role change on the caller's own
  // row (reachable unconditionally per components/admin/users-table.tsx)
  // could silently lock the caller out of every admin-gated request.
  if (values.role !== "admin" && caller.id === id) {
    return { ok: false, error: "You can't remove your own admin role." };
  }

  const supabase = await createClient();

  // AUTH-03 — reject removing the last remaining active admin's admin role,
  // mirroring deactivateAccount()'s T-02-41 last-admin check, so the panel
  // is never left with zero admins able to log in.
  if (values.role !== "admin") {
    const { count: otherActiveAdminCount } = await supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin")
      .eq("is_active", true)
      .neq("id", id);

    if (!otherActiveAdminCount) {
      return {
        ok: false,
        error: "Can't remove the last remaining admin's admin role.",
      };
    }
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      name: values.name,
      role: values.role,
      permissions: storedPermissions(values),
    })
    .eq("id", id);

  if (error) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

export async function deactivateAccount(id: string): Promise<ActionResult> {
  const caller = await requireAdmin();

  // T-02-40 — reject self-deactivation unconditionally, regardless of how
  // many other admins exist. Without this, an admin could sign themselves
  // out of the entire panel on their next request (D-05) with no recovery.
  if (caller.id === id) {
    return { ok: false, error: "You can't deactivate your own account." };
  }

  const supabase = await createClient();

  // T-02-41 — reject deactivating the last remaining active admin, so the
  // panel is never left with zero admins able to log in.
  const { count: otherActiveAdminCount } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true)
    .neq("id", id);

  if (!otherActiveAdminCount) {
    return { ok: false, error: "Can't deactivate the last remaining admin." };
  }

  // Ban the login first, so the account can't sign in or refresh a session.
  // Done before the is_active flip: the Deactivate button disappears once an
  // account is inactive, so a failed ban must leave it retryable.
  // reactivateAccount() below undoes both steps.
  await ensureWebSocketPolyfill();
  const serviceRoleClient = createAdminAuthClient();
  if (!serviceRoleClient) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  const { error: banError } = await serviceRoleClient.auth.admin.updateUserById(
    id,
    { ban_duration: "876000h" }
  );
  if (banError) {
    logError("Could not block login", banError, { userId: id });
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  // D-05 — is_active is re-checked in lib/auth/dal.ts's getProfile() on
  // every request and by every CRM read policy (has_module_permission()), so flipping
  // this flag cuts off both the admin UI and direct API reads immediately,
  // even for an access token issued before the ban.
  const { error } = await supabase
    .from("profiles")
    .update({ is_active: false })
    .eq("id", id);

  if (error) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Undoes deactivateAccount(): lifts the login ban, then flips is_active back
 * on. Unban runs first for the same reason deactivate bans first -- the
 * Reactivate button disappears once the account is active, so a failed
 * unban must leave the account inactive and the action retryable.
 */
export async function reactivateAccount(id: string): Promise<ActionResult> {
  await requireAdmin();

  await ensureWebSocketPolyfill();
  const serviceRoleClient = createAdminAuthClient();
  if (!serviceRoleClient) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }
  const { error: unbanError } =
    await serviceRoleClient.auth.admin.updateUserById(id, {
      ban_duration: "none",
    });
  if (unbanError) {
    logError("Could not lift login block", unbanError, { userId: id });
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ is_active: true })
    .eq("id", id);

  if (error) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/admin/users");
  return { ok: true };
}

/**
 * Recovery path for a lost or replaced phone: removes the account's
 * authenticator app(s), so their next sign-in asks them to set one up
 * again. Admin only (and requireAdmin() itself needs a two-step session).
 * An admin can't reset their own: another admin does it, or, if no other
 * admin can sign in, scripts/reset-two-step-login.ts with the service key.
 */
export async function resetTwoStepLogin(id: string): Promise<ActionResult> {
  const caller = await requireAdmin();

  if (caller.id === id) {
    return {
      ok: false,
      error: "You can't reset your own two-step login. Ask another admin to do it.",
    };
  }

  await ensureWebSocketPolyfill();
  const serviceRoleClient = createAdminAuthClient();
  if (!serviceRoleClient) {
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  const { data, error: listError } = await serviceRoleClient.auth.admin.mfa.listFactors({
    userId: id,
  });
  if (listError || !data) {
    logError("Could not list two-step factors", listError, { userId: id });
    return { ok: false, error: GENERIC_ERROR_MESSAGE };
  }

  for (const factor of data.factors) {
    const { error } = await serviceRoleClient.auth.admin.mfa.deleteFactor({
      id: factor.id,
      userId: id,
    });
    if (error) {
      logError("Could not remove a two-step factor", error, { userId: id });
      return { ok: false, error: GENERIC_ERROR_MESSAGE };
    }
  }

  revalidatePath("/admin/users");
  return { ok: true };
}
