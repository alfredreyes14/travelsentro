import "server-only";

import { createHash, randomBytes } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Private upload links for travel documents ("Request documents" on a
 * lead). The link holds a random secret; the database keeps only its
 * SHA-256 (document_requests.token_hash), so a database leak can't be used
 * to upload to someone's lead.
 */

export const REQUEST_VALID_DAYS = 7;
export { MAX_FILES_PER_LINK as MAX_FILES_PER_REQUEST } from "./request-status";
import { isRequestOpen } from "./request-status";

export function newRequestToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: hashRequestToken(token) };
}

export function hashRequestToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function uploadPath(token: string): string {
  return `/upload/${token}`;
}

/** Tokens are 32 base64url characters; anything else is rejected unread. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{32}$/.test(token);
}

export type OpenRequest = { id: string; contactId: string; uploadCount: number; expiresAt: string };

/**
 * The request a link belongs to, if it can still take uploads. Needs the
 * service-role client: the customer isn't signed in.
 */
export async function findOpenRequest(service: SupabaseClient, token: unknown): Promise<OpenRequest | null> {
  if (!isWellFormedToken(token)) return null;
  const { data, error } = await service
    .from("document_requests")
    .select("id, contact_id, upload_count, expires_at, disabled_at")
    .eq("token_hash", hashRequestToken(token))
    .maybeSingle();
  if (error || !data || !isRequestOpen(data)) return null;
  return { id: data.id, contactId: data.contact_id, uploadCount: data.upload_count, expiresAt: data.expires_at };
}
