import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { authCookieOptions } from "./cookie-options";

const UNGATED_ADMIN_PATHS = [
  "/admin/login",
  "/admin/forgot-password",
  "/admin/reset-password",
  "/admin/auth/confirm",
];

/**
 * Optimistic session refresh for proxy.ts (Next.js 16 — see node_modules/next/dist/docs
 * 01-app/03-api-reference/03-file-conventions/proxy.md). Refreshes the Supabase session
 * cookie on every request and redirects obviously-unauthenticated /admin/* visits.
 *
 * This is an OPTIMISTIC check only — never the sole authorization boundary. Real
 * enforcement happens in lib/auth/dal.ts (getProfile()/requireModule()) and RLS.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: authCookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          // Must re-create response INSIDE this callback — building it before
          // setAll runs drops the refreshed session cookie (Pitfall 2).
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getClaims() rather than getUser(): this runs on every /admin request,
  // including link prefetches, and getUser() is always a round-trip to
  // Supabase Auth. getClaims() still refreshes an expired session (it reads
  // the session first, which triggers setAll above) but verifies the JWT
  // locally when the project uses asymmetric signing keys; with legacy
  // shared-secret keys it falls back to the same network check as before.
  // lib/auth/dal.ts still calls getUser() -- that, plus RLS, is the real
  // gate.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims ?? null;

  const isUngatedAdminPath = UNGATED_ADMIN_PATHS.some((path) =>
    request.nextUrl.pathname.startsWith(path)
  );

  if (
    !user &&
    request.nextUrl.pathname.startsWith("/admin") &&
    !isUngatedAdminPath
  ) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }

  return response;
}
