import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { can, type Action, type Module } from "@/lib/auth/permissions";
import type { Tables } from "@/types/database";

export type Profile = Tables<"profiles">;

export const TWO_STEP_SETUP_PATH = "/admin/mfa/setup";
export const TWO_STEP_VERIFY_PATH = "/admin/mfa/verify";

export type AuthState = {
  user: User;
  /** "aal1" after the password, "aal2" after the authenticator code. */
  aal: string | null;
  /** Has a verified authenticator app (TOTP factor). */
  hasAuthenticator: boolean;
};

function accessTokenClaims(token: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

/**
 * Server-only Data Access Layer (DAL) — re-validates the session and the
 * caller's profiles row before any Server Action or Server Component
 * proceeds. See RESEARCH.md Pattern 2.
 *
 * The access token is checked with Supabase Auth (getUser(token), never
 * trusting getSession() alone); its `aal` claim is then read from that same,
 * verified token.
 */
export const getAuthState = cache(async (): Promise<AuthState> => {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) {
    redirect("/admin/login");
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(token);

  if (error || !user) {
    redirect("/admin/login");
  }

  const aal = accessTokenClaims(token).aal;
  return {
    user,
    aal: typeof aal === "string" ? aal : null,
    hasAuthenticator: (user.factors ?? []).some(
      (factor) => factor.factor_type === "totp" && factor.status === "verified"
    ),
  };
});

/** A signed-in user, whether or not they've entered their authenticator code yet. */
export const verifySession = cache(async (): Promise<User> => {
  return (await getAuthState()).user;
});

/**
 * Two-step login is required for every admin and staff account (decided
 * 28 Nov 2026). A password-only (aal1) session is sent to set up an
 * authenticator app, or to enter its code; RLS gives such a session no data
 * either (20261128140000_require_two_step_login).
 */
export const requireTwoStep = cache(async (): Promise<User> => {
  const { user, aal, hasAuthenticator } = await getAuthState();
  if (aal !== "aal2") {
    redirect(hasAuthenticator ? TWO_STEP_VERIFY_PATH : TWO_STEP_SETUP_PATH);
  }
  return user;
});

export const getProfile = cache(async (): Promise<Profile> => {
  const user = await requireTwoStep();
  const supabase = await createClient();

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  // Re-checking is_active here (not just at login) on every request is what
  // makes D-05's "kills session immediately" true (Pitfall 3).
  if (error || !profile || !profile.is_active) {
    redirect("/admin/login");
  }

  return profile;
});

/**
 * Throws unless the caller may do `action` (or any of `action`, when an
 * array) in `module`. Admins pass every check. RLS enforces the same rules
 * independently (has_module_permission()).
 */
export async function requireModule(
  module: Module,
  action: Action | readonly Action[]
): Promise<Profile> {
  const profile = await getProfile();

  if (!can(profile, module, action)) {
    throw new Error("Forbidden");
  }

  return profile;
}

export async function requireAdmin(): Promise<Profile> {
  const profile = await getProfile();

  if (profile.role !== "admin") {
    throw new Error("Forbidden");
  }

  return profile;
}

/**
 * redirect()-based counterpart to requireModule(), for use in Server
 * Component page renders (not Server Actions). Mirrors getProfile()'s
 * existing redirect("/admin/login") pattern above -- redirect() is called
 * as a bare statement, never inside a try/catch, so Next's internal
 * NEXT_REDIRECT signal is never swallowed. requireModule() itself throws
 * instead, since Server Action call sites depend on the throw being a
 * catchable rejection.
 */
export async function requireModuleOrRedirect(
  module: Module,
  action: Action | readonly Action[] = "read"
): Promise<Profile> {
  const profile = await getProfile();

  if (!can(profile, module, action)) {
    redirect("/admin/forbidden");
  }

  return profile;
}

/**
 * redirect()-based counterpart to requireAdmin(), for use in Server
 * Component page renders (not Server Actions). See
 * requireModuleOrRedirect() above for rationale.
 */
export async function requireAdminOrRedirect(): Promise<Profile> {
  const profile = await getProfile();

  if (profile.role !== "admin") {
    redirect("/admin/forbidden");
  }

  return profile;
}
