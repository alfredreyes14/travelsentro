import { randomUUID } from "node:crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { db, mockRequests, resetMock } from "./helpers";

/**
 * Spam protection on the public inquiry form (/api/inquiries): the
 * Turnstile "are you human?" check and the 5-per-hour per-visitor limit.
 * Each test uses its own made-up IP (x-real-ip, which Vercel sets in
 * production) so their counts don't mix.
 */

const randomIp = () =>
  `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;

function inquiry(overrides: Record<string, unknown> = {}) {
  const tag = randomUUID().slice(0, 8);
  return {
    requestId: randomUUID(),
    name: `E2E Spam Check ${tag}`,
    email: `e2e-spam-${tag}@example.com`,
    phone: "09170000000",
    message: "E2E inquiry",
    turnstileToken: "e2e-pass",
    ...overrides,
  };
}

async function submit(request: APIRequestContext, ip: string, body: Record<string, unknown>) {
  const res = await request.post("/api/inquiries", { data: body, headers: { "x-real-ip": ip } });
  return { status: res.status(), body: await res.json() };
}

async function contactExists(email: string) {
  const { data, error } = await db().from("contacts").select("id").eq("email", email);
  if (error) throw error;
  return (data ?? []).length > 0;
}

test.beforeEach(async () => {
  await resetMock();
});

test("an inquiry without a passed human check is rejected and not saved", async ({ request }) => {
  const ip = randomIp();
  for (const turnstileToken of [undefined, "a-bot-token", "e2e-other-action"]) {
    const body = inquiry({ turnstileToken });
    const result = await submit(request, ip, body);
    expect(result).toEqual({ status: 403, body: { ok: false, error: "verification_failed" } });
    expect(await contactExists(body.email)).toBe(false);
  }

  const down = inquiry({ turnstileToken: "e2e-down" });
  expect(await submit(request, ip, down)).toEqual({
    status: 503,
    body: { ok: false, error: "verification_unavailable" },
  });
  expect(await contactExists(down.email)).toBe(false);

  // Nothing was emailed.
  expect((await mockRequests()).filter((r) => r.path.startsWith("/resend"))).toHaveLength(0);
});

test("a passed check saves the inquiry and sends the visitor's IP to Cloudflare", async ({ request }) => {
  const ip = randomIp();
  const body = inquiry();
  expect(await submit(request, ip, body)).toEqual({ status: 200, body: { ok: true } });
  expect(await contactExists(body.email)).toBe(true);

  const verify = (await mockRequests()).find((r) => r.path === "/turnstile/siteverify");
  expect(verify?.body).toMatchObject({
    secret: "e2e-turnstile-secret",
    response: "e2e-pass",
    remoteip: ip,
    idempotency_key: body.requestId,
  });
});

test("one visitor can send 5 inquiries an hour; a retry isn't counted twice", async ({ request }) => {
  const ip = randomIp();
  const first = inquiry();
  expect((await submit(request, ip, first)).status).toBe(200);
  // The same submission again (double click / network retry) doesn't use up the limit.
  expect((await submit(request, ip, first)).status).toBe(200);
  for (let i = 0; i < 4; i++) {
    expect((await submit(request, ip, inquiry())).status).toBe(200);
  }

  const sixth = inquiry();
  const blocked = await request.post("/api/inquiries", { data: sixth, headers: { "x-real-ip": ip } });
  expect(blocked.status()).toBe(429);
  expect(blocked.headers()["retry-after"]).toBe("3600");
  expect(await blocked.json()).toEqual({ ok: false, error: "rate_limited" });
  expect(await contactExists(sixth.email)).toBe(false);

  // Another visitor isn't affected.
  expect((await submit(request, randomIp(), inquiry())).status).toBe(200);

  // The IP itself is never stored, only a keyed hash of it.
  const { data: hits } = await db()
    .from("inquiry_rate_limit_hits")
    .select("visitor_hash")
    .eq("request_id", first.requestId);
  expect(hits).toHaveLength(1);
  expect(hits?.[0]?.visitor_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(hits?.[0]?.visitor_hash).not.toContain(ip);
});

test("the public and signed-in keys can't touch the rate limit", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const { E2E_ENV } = await import("./env");
  const anon = createClient(E2E_ENV.NEXT_PUBLIC_SUPABASE_URL, E2E_ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const rpc = await anon.rpc("check_inquiry_rate_limit", {
    p_visitor_hash: "0".repeat(64),
    p_request_id: randomUUID(),
    p_limit: 1000,
    p_window_seconds: 60,
  });
  expect(rpc.error).not.toBeNull();
  const read = await anon.from("inquiry_rate_limit_hits").select("id");
  expect(read.error !== null || (read.data ?? []).length === 0).toBe(true);
});

test("the contact form sends a Turnstile token and gets a fresh one for the next send", async ({ page }) => {
  // Stand-in for Cloudflare's script: renders a widget that "passes" at once.
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.turnstile = {
        render(el, opts) { window.__cb = opts.callback; el.textContent = "human check passed"; setTimeout(() => opts.callback("e2e-pass"), 50); window.__renders = (window.__renders || 0) + 1; return "w1"; },
        reset(id) { window.__resets = (window.__resets || 0) + 1; setTimeout(() => window.__cb && window.__cb("e2e-pass"), 50); },
        remove() {},
      };`,
    })
  );
  await page.setExtraHTTPHeaders({ "x-real-ip": randomIp() });

  const sent: Record<string, unknown>[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/inquiries") && req.method() === "POST") {
      sent.push(req.postDataJSON());
    }
  });

  await page.goto("/contact");
  await expect(page.getByTestId("turnstile").first()).toHaveText("human check passed");

  const tag = randomUUID().slice(0, 8);
  const email = `e2e-form-${tag}@example.com`;
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Send Inquiry" }) });
  await form.getByLabel("Name").fill(`E2E Form ${tag}`);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Phone").fill("09170000000");
  await form.getByLabel("Message").fill("Hello from the e2e form test");
  await form.getByRole("button", { name: "Send Inquiry" }).click();

  await expect(page.getByText("Inquiry sent!")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ email, turnstileToken: "e2e-pass" });
  expect(await contactExists(email)).toBe(true);
  // The used token is thrown away after the send.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __resets?: number }).__resets ?? 0)).toBe(1);
});
