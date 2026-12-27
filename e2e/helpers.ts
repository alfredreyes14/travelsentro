import { createHmac, randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import type { APIRequestContext, Page } from "@playwright/test";

import { E2E_ENV, MOCK_URL } from "./env";

/** Service-role database client: tests arrange and check data with it. */
export function db() {
  return createClient(E2E_ENV.NEXT_PUBLIC_SUPABASE_URL, E2E_ENV.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
}

export const ADMIN = { email: "e2e-admin@example.com", password: "e2e-Password-123!" };
export const PAGE_ID = "446521218543410";
const MOCK = MOCK_URL;
const DAY = 24 * 60 * 60 * 1000;

export const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
export const daysAgo = (days: number) => ago(days * DAY);
export const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;

// ------------------------------------------------ fake outside services

export async function resetMock() {
  await fetch(`${MOCK}/__reset`, { method: "POST" });
}

export type MockRequest = { method: string; path: string; body: unknown };

export async function mockRequests(): Promise<MockRequest[]> {
  return (await fetch(`${MOCK}/__requests`)).json();
}

/** Emails the app sent through the fake Resend (batch sends, flattened). */
type SentEmail = { from: string; to: string; subject: string; html: string };

export async function sentEmails(): Promise<SentEmail[]> {
  const out: SentEmail[] = [];
  for (const r of await mockRequests()) {
    if (r.path.startsWith("/resend/emails/batch") && Array.isArray(r.body)) {
      for (const e of r.body as (Omit<SentEmail, "to"> & { to: string | string[] })[]) {
        out.push({
          from: e.from,
          to: String(Array.isArray(e.to) ? e.to[0] : e.to),
          subject: e.subject,
          html: e.html,
        });
      }
    }
  }
  return out;
}

type FakeMessage = {
  from: "customer" | "page";
  text?: string;
  image?: boolean;
  minutesAgo: number;
};

/** One Messenger chat as the Conversations API returns it. */
export function chat(psid: string, name: string, messages: FakeMessage[]) {
  const sorted = [...messages].sort((a, b) => a.minutesAgo - b.minutesAgo); // newest first
  return {
    id: `t_${psid}`,
    link: `/${PAGE_ID}/inbox/${psid}/?section=messages`,
    updated_time: ago((sorted[0]?.minutesAgo ?? 0) * 60_000),
    participants: { data: [{ id: psid, name }, { id: PAGE_ID, name: "TravelSentro" }] },
    messages: {
      data: sorted.map((m, i) => ({
        id: `m_${psid}_${i}`,
        message: m.text ?? "",
        created_time: ago(m.minutesAgo * 60_000),
        from: { id: m.from === "page" ? PAGE_ID : psid },
        ...(m.image ? { attachments: { data: [{ mime_type: "image/jpeg" }] } } : {}),
      })),
    },
  };
}

export async function setConversations(conversations: unknown[]) {
  await fetch(`${MOCK}/__conversations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(conversations),
  });
}

/** One lead as Meta's /{form-id}/leads returns it. */
export type FakeMetaLead = { id: string; [field: string]: unknown };

export function metaLead(id: string, formId: string, name: string, extra: Record<string, unknown> = {}): FakeMetaLead {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, ".");
  return {
    id,
    created_time: new Date().toISOString().replace("Z", "+0000"),
    form_id: formId,
    field_data: [
      { name: "full_name", values: [name] },
      { name: "email", values: [`${slug}@example.com`] },
      { name: "which_china_package_do_you_want_to_avail?", values: ["Beijing 5D4N"] },
    ],
    ...extra,
  };
}

type FakeLeadForm = { id: string; name: string; leads: unknown[] };

/** The lead forms (and their leads) the Meta lead sync reads next. */
export async function setLeadForms(forms: FakeLeadForm[], error?: { status: number; body: unknown }) {
  await fetch(`${MOCK}/__lead-forms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ forms, error }),
  });
}

/** Makes the next Messenger check read chats from the last `minutes`. */
export async function rewindMessengerSync(minutes = 120) {
  const { error } = await db()
    .from("messenger_sync_state")
    .update({ last_synced_at: ago(minutes * 60_000) })
    .eq("id", true);
  if (error) throw error;
}

// ------------------------------------------------ crons

export async function runCron(request: APIRequestContext, path: string) {
  const res = await request.get(path, {
    headers: { authorization: `Bearer ${E2E_ENV.CRON_SECRET}` },
  });
  return { status: res.status(), body: await res.json() };
}

// ------------------------------------------------ test data

type LeadOptions = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  stage?: string;
  clientType?: "b2c" | "b2b";
  /** When the lead came in / entered its stage. */
  daysOld?: number;
  stageDaysAgo?: number;
  inquiry?: boolean;
  messengerPsid?: string | null;
};

export async function seedLead(options: LeadOptions = {}) {
  const name = options.name ?? unique("E2E Lead");
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, ".");
  const createdAt = daysAgo(options.daysOld ?? 2);
  const { data, error } = await db()
    .from("contacts")
    .insert({
      name,
      email: options.email === undefined ? `${slug}@example.com` : options.email,
      phone: options.phone ?? null,
      client_type: options.clientType ?? "b2c",
      stage: options.stage ?? "new",
      messenger_psid: options.messengerPsid ?? null,
      created_at: createdAt,
      stage_changed_at: daysAgo(options.stageDaysAgo ?? options.daysOld ?? 2),
    })
    .select("id, name, email")
    .single();
  if (error) throw error;

  if (options.inquiry !== false) {
    const { error: inquiryError } = await db().from("inquiries").insert({
      contact_id: data.id,
      request_id: randomUUID(),
      message: "E2E inquiry",
      created_at: createdAt,
    });
    if (inquiryError) throw inquiryError;
  }
  return data as { id: string; name: string; email: string | null };
}

export async function contact(id: string) {
  const { data, error } = await db().from("contacts").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

// ------------------------------------------------ two-step login (TOTP)

function base32Decode(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/[\s=]/g, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** The 6-digit code an authenticator app would show (RFC 6238, 30 s, SHA-1). */
export function totpCode(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const lastCode = new Map<string, string>();

/** A code not used before for this secret (waits for the next 30 s step if needed). */
export async function freshTotpCode(secret: string): Promise<string> {
  let code = totpCode(secret);
  if (lastCode.get(secret) === code) {
    await new Promise((resolve) => setTimeout(resolve, 30_000 - (Date.now() % 30_000) + 500));
    code = totpCode(secret);
  }
  lastCode.set(secret, code);
  return code;
}

export async function logIn(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log In" }).click();
}

const leftTwoStep = (url: URL) => !/^\/admin\/(mfa|login)/.test(url.pathname);

/** On the setup screen: turns on two-step login and returns the secret. */
export async function setUpTwoStep(page: Page): Promise<string> {
  await page.waitForURL(/\/admin\/mfa\/setup$/);
  await page.getByRole("button", { name: "Set up two-step login" }).click();
  const secret = await page.getByTestId("totp-secret").getAttribute("data-secret");
  if (!secret) throw new Error("no TOTP secret on the setup screen");
  await page.getByLabel("6-digit code").fill(await freshTotpCode(secret));
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  await page.waitForURL(leftTwoStep);
  return secret;
}

/** On the code screen: enters the current code. */
export async function enterTwoStepCode(page: Page, secret: string) {
  await page.waitForURL(/\/admin\/mfa\/verify$/);
  await page.getByLabel("6-digit code").fill(await freshTotpCode(secret));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(leftTwoStep);
}

/** Removes every authenticator factor from an account (as an admin reset would). */
export async function removeTwoStep(userId: string) {
  const { data, error } = await db().auth.admin.mfa.listFactors({ userId });
  if (error) throw error;
  for (const factor of data.factors) {
    const { error: deleteError } = await db().auth.admin.mfa.deleteFactor({ id: factor.id, userId });
    if (deleteError) throw deleteError;
  }
}

/**
 * An active staff account, made directly in the database (not through the
 * Users page). New profiles start inactive, so this switches it on.
 */
export async function createStaff(permissions: Record<string, Record<string, boolean>>) {
  const email = `${unique("e2e-staff").replace(/\s+/g, "-")}@example.com`;
  const password = `e2e-Staff-${randomUUID()}`;
  const { data, error } = await db().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  const { error: profileError } = await db()
    .from("profiles")
    .update({ is_active: true, name: "E2E Staff", permissions })
    .eq("id", data.user.id);
  if (profileError) throw profileError;
  return { id: data.user.id, email, password };
}

// ------------------------------------------------ SOA form

/** Picks the SOA's service, e.g. "Tour Package", in the SOA form. */
export async function pickService(page: Page, label = "Tour Package") {
  await page.getByRole("combobox", { name: "Service" }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

/** Picks the SOA's customer (a CRM contact) in the SOA form. */
export async function pickCustomer(page: Page, name: string) {
  await page.getByPlaceholder("Pick a customer from the CRM...").fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name}( |$)`) }).click();
}
