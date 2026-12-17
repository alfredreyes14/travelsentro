/**
 * Auth cookie name shared by every Supabase client (server, browser, proxy).
 *
 * Production keeps Supabase's default name, sb-<project-ref>-auth-token, so
 * nobody signed in there is logged out. Any other Vercel deployment
 * (staging, previews) adds its environment to the name, e.g.
 * sb-<ref>-auth-token-preview. A session cookie from one environment then
 * can never be read as a session by another, even if both point at the same
 * Supabase project or a cookie ever gets set on the parent domain.
 *
 * NEXT_PUBLIC_VERCEL_ENV is inlined at build time into both the server and
 * browser code, so every client in one deployment always agrees on the name.
 * When it's unset (local dev, e2e) the default name is used, as before.
 */
const vercelEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;

function authCookieName(): string | undefined {
  if (!vercelEnv || vercelEnv === "production") return undefined;
  const projectRef = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];
  return `sb-${projectRef}-auth-token-${vercelEnv}`;
}

const name = authCookieName();

export const authCookieOptions = name ? { name } : undefined;
