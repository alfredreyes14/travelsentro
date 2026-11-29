import "server-only";

import { createHmac } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Per-visitor limit on inquiry submissions: 5 per rolling hour per IP
 * address (decided 28 Nov 2026). Backed by check_inquiry_rate_limit()
 * (supabase/migrations/20261128130000_inquiry_rate_limit.sql), so it costs
 * nothing beyond the free Supabase project.
 *
 * The IP is never stored: the table holds an HMAC of it, keyed with the
 * service-role key (already a server-only secret), so the stored value
 * can't be reversed by trying every IPv4 address. Rotating that key simply
 * resets everyone's count.
 */
export const INQUIRY_LIMIT = 5;
export const INQUIRY_WINDOW_SECONDS = 60 * 60;

/**
 * The visitor's IP. Vercel sets x-real-ip and x-forwarded-for itself and
 * overwrites any value the visitor sends, so they can't be spoofed there.
 * Null when neither is present (local dev).
 */
export function clientIp(headers: Headers): string | null {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || null;
}

export function visitorHash(ip: string | null, purpose = "inquiry"): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  return createHmac("sha256", key).update(`${purpose}:${ip ?? "unknown"}`).digest("hex");
}

export type RateLimitOutcome = { allowed: true; failedOpen?: true } | { allowed: false };

/**
 * Records this submission and says whether it's within the limit. A retry
 * of the same requestId isn't counted twice. If the check itself fails
 * (database error) the submission is allowed: record_inquiry() would fail
 * the same way, and a real customer shouldn't be blocked by a counter.
 */
export async function checkInquiryRateLimit(
  supabase: SupabaseClient,
  ip: string | null,
  requestId: string
): Promise<RateLimitOutcome> {
  const { data, error } = await supabase.rpc("check_inquiry_rate_limit", {
    p_visitor_hash: visitorHash(ip),
    p_request_id: requestId,
    p_limit: INQUIRY_LIMIT,
    p_window_seconds: INQUIRY_WINDOW_SECONDS,
  });
  if (error || typeof data !== "boolean") return { allowed: true, failedOpen: true };
  return data ? { allowed: true } : { allowed: false };
}

/**
 * The customer document upload page: 10 upload batches per hour per
 * visitor, on the same counter table (a different hash, so the two limits
 * never mix).
 */
export const UPLOAD_BATCH_LIMIT = 10;

export async function checkUploadRateLimit(
  supabase: SupabaseClient,
  ip: string | null,
  requestId: string
): Promise<RateLimitOutcome> {
  const { data, error } = await supabase.rpc("check_inquiry_rate_limit", {
    p_visitor_hash: visitorHash(ip, "upload"),
    p_request_id: requestId,
    p_limit: UPLOAD_BATCH_LIMIT,
    p_window_seconds: INQUIRY_WINDOW_SECONDS,
  });
  if (error || typeof data !== "boolean") return { allowed: true, failedOpen: true };
  return data ? { allowed: true } : { allowed: false };
}
