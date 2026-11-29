"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

/**
 * Cloudflare Turnstile ("are you human?") for the inquiry form. Renders
 * nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY isn't set, and the route
 * (lib/spam/turnstile.ts) then accepts submissions without a token only if
 * TURNSTILE_SECRET_KEY is also unset.
 *
 * Tokens are single-use: bump `resetSignal` after every submit attempt to
 * get a fresh one. `onToken(null)` means "no valid token right now"
 * (expired, errored, or reset).
 */

type TurnstileRenderOptions = {
  sitekey: string;
  action?: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
};

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export function TurnstileWidget({
  onToken,
  resetSignal,
  action = "inquiry",
}: {
  onToken: (token: string | null) => void;
  resetSignal: number;
  /** Which form the token is for; the server checks it (lib/spam/turnstile.ts). */
  action?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [scriptReady, setScriptReady] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    const turnstile = window.turnstile;
    if (!scriptReady || !TURNSTILE_SITE_KEY || !containerRef.current || !turnstile) return;
    const id = turnstile.render(containerRef.current, {
      sitekey: TURNSTILE_SITE_KEY,
      action,
      callback: (token) => onTokenRef.current(token),
      "expired-callback": () => onTokenRef.current(null),
      "error-callback": () => onTokenRef.current(null),
    });
    widgetIdRef.current = id;
    return () => {
      turnstile.remove(id);
      widgetIdRef.current = null;
    };
  }, [scriptReady, action]);

  useEffect(() => {
    if (resetSignal === 0 || !widgetIdRef.current) return;
    window.turnstile?.reset(widgetIdRef.current);
    onTokenRef.current(null);
  }, [resetSignal]);

  if (!TURNSTILE_SITE_KEY) return null;

  return (
    <>
      <Script src={SCRIPT_URL} strategy="afterInteractive" onReady={() => setScriptReady(true)} />
      <div ref={containerRef} className="min-h-[65px]" data-testid="turnstile" />
    </>
  );
}
