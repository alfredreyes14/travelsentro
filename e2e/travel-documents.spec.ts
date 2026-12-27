import { randomUUID } from "node:crypto";

import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

import { MOCK_URL } from "./env";
import { chat, daysAgo, db, resetMock, rewindMessengerSync, runCron, seedLead, setConversations, unique } from "./helpers";

/**
 * Travel documents (20261202130000_travel_document_uploads.sql): staff send
 * a private upload link, the customer uploads passport copies, staff open
 * them, and the nightly job deletes them 30 days after the trip. Storage is
 * the fake S3 in e2e/mock-server.ts.
 */

test.beforeEach(async () => {
  await resetMock();
});

const PDF = { name: "passport.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 e2e passport") };
const JPG = { name: "visa-photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) };

type StoredObject = { key: string; size: number; contentType: string };

async function storedObjects(): Promise<StoredObject[]> {
  return (await fetch(`${MOCK_URL}/__objects`)).json();
}

async function documents(contactId: string) {
  const { data, error } = await db()
    .from("contact_documents")
    .select("id, kind, storage_key, uploaded_by_customer, file_name")
    .eq("contact_id", contactId);
  if (error) throw error;
  return data;
}

async function activity(action: string, contactId: string) {
  const { data } = await db().from("activity_log").select("actor_name, details").eq("action", action).contains("contact_ids", [contactId]);
  return data ?? [];
}

/** Stand-in for Cloudflare's script: a widget that passes at once, as the upload page. */
async function fakeTurnstile(page: Page) {
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.turnstile = {
        render(el, opts) { window.__cb = opts.callback; el.textContent = "human check passed"; setTimeout(() => opts.callback("e2e-pass-documents"), 30); return "w1"; },
        reset() { setTimeout(() => window.__cb && window.__cb("e2e-pass-documents"), 30); },
        remove() {},
      };`,
    })
  );
}

/** Staff click "Request documents" on the lead page; returns the link. */
async function requestLink(page: Page, contactId: string): Promise<string> {
  await page.goto(`/admin/crm/${contactId}`);
  await page.getByRole("button", { name: "Request documents" }).click();
  const input = page.getByTestId("document-link");
  await expect(input).toHaveValue(/\/upload\/[A-Za-z0-9_-]{32}$/);
  const url = await input.inputValue();
  await page.keyboard.press("Escape");
  return url;
}

/** The customer's phone: no staff login. */
async function asCustomer<T>(browser: Browser, fn: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ "x-real-ip": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` });
  try {
    await fakeTurnstile(page);
    return await fn(page);
  } finally {
    await context.close();
  }
}

const tokenOf = (url: string) => url.split("/upload/")[1];

async function startUpload(request: APIRequestContext, body: Record<string, unknown>) {
  const res = await request.post("/api/document-upload/start", {
    data: { batchId: randomUUID(), turnstileToken: "e2e-pass-documents", ...body },
    headers: { "x-real-ip": `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}` },
  });
  return { status: res.status(), body: await res.json() };
}

test("staff send a link, the customer uploads, staff open the file, all logged", async ({ page, browser }) => {
  const lead = await seedLead({ name: unique("E2E Passport Lead") });
  const url = await requestLink(page, lead.id);

  await test.step("the customer uploads two files from the link", async () => {
    await asCustomer(browser, async (customer) => {
      await customer.goto(new URL(url).pathname);
      await expect(customer.getByRole("heading", { name: "Upload your travel documents" })).toBeVisible();
      // Nothing about the customer is shown on the page.
      await expect(customer.locator("body")).not.toContainText(lead.name);
      await expect(customer.getByTestId("turnstile")).toHaveText("human check passed");
      await expect(customer.getByRole("button", { name: "Choose files" })).toBeEnabled();
      await customer.getByTestId("document-input").setInputFiles([PDF, JPG]);
      await expect(customer.getByText("2 files received.")).toBeVisible();
    });
  });

  await test.step("the files are on the lead, in private storage, marked as from the customer", async () => {
    const docs = await documents(lead.id);
    expect(docs).toHaveLength(2);
    expect(docs.every((d) => d.kind === "travel" && d.uploaded_by_customer)).toBe(true);
    const stored = await storedObjects();
    for (const doc of docs) {
      expect(stored.some((o) => o.key === `e2e-private/${doc.storage_key}`)).toBe(true);
    }
    expect(await activity("customer_upload", lead.id)).toHaveLength(2);
    expect(await activity("request_documents", lead.id)).toHaveLength(1);
  });

  await test.step("staff see them, with a reminder to set the trip date", async () => {
    await page.goto(`/admin/crm/${lead.id}`);
    await expect(page.getByText("passport.pdf")).toBeVisible();
    await expect(page.getByText("Uploaded by the customer").first()).toBeVisible();
    await expect(page.getByTestId("trip-date-reminder")).toBeVisible();
    await expect(page.getByTestId("open-link")).toContainText("2 files");
  });

  await test.step("opening a file goes through a short-lived link and is logged", async () => {
    const doc = (await documents(lead.id)).find((d) => d.file_name === "passport.pdf")!;
    const res = await page.request.get(`/admin/crm/${lead.id}/documents/${doc.id}`, { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    const location = res.headers()["location"];
    expect(location).toContain(`${MOCK_URL}/s3/e2e-private/${doc.storage_key}`);
    expect(location).toContain("X-Amz-Expires=300");
    const file = await page.request.get(location);
    expect(await file.body()).toEqual(PDF.buffer);
    const opened = await activity("download_document", lead.id);
    expect(opened.length).toBeGreaterThanOrEqual(1);
  });

  await test.step("setting the trip end date shows when they'll be deleted", async () => {
    await page.getByLabel("Trip end date").fill("2026-12-20");
    await page.getByRole("button", { name: "Save date" }).click();
    await expect(page.getByText("Trip end date saved.")).toBeVisible();
    await expect(page.getByText("These files will be deleted on Jan 20, 2027.")).toBeVisible();
    await expect(page.getByTestId("trip-date-reminder")).toHaveCount(0);
  });
});

test.describe("the link refuses what it should", () => {
  test("a turned-off link stops working at once", async ({ page, browser }) => {
    const lead = await seedLead({ name: unique("E2E Off Link") });
    const url = await requestLink(page, lead.id);
    await page.reload();
    await page.getByTestId("open-link").getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByText("Link turned off.")).toBeVisible();
    await asCustomer(browser, async (customer) => {
      await customer.goto(new URL(url).pathname);
      await expect(customer.getByTestId("link-closed")).toBeVisible();
      await expect(customer.getByTestId("document-input")).toHaveCount(0);
    });
    const { status, body } = await startUpload(page.request, { token: tokenOf(url), files: [{ name: "a.pdf", type: "application/pdf", size: 10 }] });
    expect([status, body.error]).toEqual([410, "link_closed"]);
  });

  test("an expired link shows a clear message", async ({ page, browser }) => {
    const lead = await seedLead({ name: unique("E2E Expired Link") });
    const url = await requestLink(page, lead.id);
    await db().from("document_requests").update({ expires_at: daysAgo(1) }).eq("contact_id", lead.id);
    await asCustomer(browser, async (customer) => {
      await customer.goto(new URL(url).pathname);
      await expect(customer.getByTestId("link-closed")).toContainText("no longer works");
    });
  });

  test("a made-up link shows the same message (no hint whether it exists)", async ({ browser }) => {
    await asCustomer(browser, async (customer) => {
      await customer.goto(`/upload/${"A".repeat(32)}`);
      await expect(customer.getByTestId("link-closed")).toBeVisible();
      await customer.goto("/upload/not-a-token");
      await expect(customer.getByTestId("link-closed")).toBeVisible();
    });
  });

  test("no human check, wrong file type, too many files, or a foreign key are refused", async ({ page }) => {
    const lead = await seedLead({ name: unique("E2E Refusals") });
    const other = await seedLead({ name: unique("E2E Other Lead") });
    const token = tokenOf(await requestLink(page, lead.id));
    const file = { name: "passport.pdf", type: "application/pdf", size: 1000 };

    expect((await startUpload(page.request, { token, files: [file], turnstileToken: undefined })).status).toBe(403);
    expect((await startUpload(page.request, { token, files: [file], turnstileToken: "e2e-pass" })).status).toBe(403);

    const word = await startUpload(page.request, {
      token,
      files: [{ name: "cv.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1000 }],
    });
    expect([word.status, word.body.error]).toEqual([400, "bad_file"]);

    const big = await startUpload(page.request, { token, files: [{ ...file, size: 21 * 1024 * 1024 }] });
    expect([big.status, big.body.error]).toEqual([400, "bad_file"]);

    await db().from("document_requests").update({ upload_count: 19 }).eq("contact_id", lead.id);
    const many = await startUpload(page.request, { token, files: [file, file] });
    expect([many.status, many.body.error, many.body.room]).toEqual([400, "too_many_files", 1]);

    // A key for another lead, or a file that was never uploaded.
    const foreign = await page.request.post("/api/document-upload/confirm", {
      data: { token, key: `contacts/${other.id}/${randomUUID()}.pdf`, fileName: "x.pdf" },
    });
    expect(foreign.status()).toBe(400);
    const missing = await page.request.post("/api/document-upload/confirm", {
      data: { token, key: `contacts/${lead.id}/${randomUUID()}.pdf`, fileName: "x.pdf" },
    });
    expect((await missing.json()).error).toBe("not_uploaded");
    expect(await documents(lead.id)).toHaveLength(0);
    expect(await documents(other.id)).toHaveLength(0);
  });

  test("a file that lies about its type is deleted, not saved", async ({ page }) => {
    const lead = await seedLead({ name: unique("E2E Liar") });
    const token = tokenOf(await requestLink(page, lead.id));
    const { body } = await startUpload(page.request, { token, files: [{ name: "a.pdf", type: "application/pdf", size: 10 }] });
    const target = body.uploads[0] as { key: string; url: string };
    // The browser sends an HTML file to the PDF slot.
    await page.request.put(target.url, { data: "<script>alert(1)</script>", headers: { "content-type": "text/html" } });
    const res = await page.request.post("/api/document-upload/confirm", { data: { token, key: target.key, fileName: "a.pdf" } });
    expect((await res.json()).error).toBe("bad_file");
    expect(await documents(lead.id)).toHaveLength(0);
    expect((await storedObjects()).some((o) => o.key.endsWith(target.key))).toBe(false);
  });
});

test("the Travel documents section is B2C only, and follows a converted contact", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Docs Agency"), clientType: "b2b" });
  await page.goto(`/admin/crm/${lead.id}`);
  await expect(page.getByText("Transaction History", { exact: true })).toBeVisible();
  await expect(page.getByText("Travel documents")).toHaveCount(0);

  await page.getByRole("button", { name: "Convert to B2C" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Convert", exact: true }).click();
  await expect(page.getByText("Travel documents")).toBeVisible();

  await page.getByRole("button", { name: "Convert to B2B" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Convert", exact: true }).click();
  await expect(page.getByText("Transaction History", { exact: true })).toBeVisible();
  await expect(page.getByText("Travel documents")).toHaveCount(0);
});

test("staff can upload a passport they got in chat, on a B2C lead, and are reminded to delete it there", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Staff Upload") });
  await page.goto(`/admin/crm/${lead.id}`);
  const card = page.locator("[data-slot=card]").filter({ hasText: "Travel documents" });
  // Through the real button, so the page is ready before the file is picked.
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "Upload" }).click();
  await (await chooser).setFiles([JPG]);
  await expect(page.getByText(/Now delete it from the chat or email/)).toBeVisible();
  const docs = await documents(lead.id);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({ kind: "travel", uploaded_by_customer: false });
});

test("the nightly job deletes travel files 30 days after the trip, and leftover uploads", async ({ page, browser, request }) => {
  const done = await seedLead({ name: unique("E2E Trip Done") });
  const recent = await seedLead({ name: unique("E2E Trip Recent") });
  for (const lead of [done, recent]) {
    const url = await requestLink(page, lead.id);
    await asCustomer(browser, async (customer) => {
      await customer.goto(new URL(url).pathname);
      await expect(customer.getByRole("button", { name: "Choose files" })).toBeEnabled();
      await customer.getByTestId("document-input").setInputFiles([PDF]);
      await expect(customer.getByText("1 file received.")).toBeVisible();
    });
  }
  const isoDaysAgo = (n: number) => daysAgo(n).slice(0, 10);
  await db().from("contacts").update({ trip_end_date: isoDaysAgo(31) }).eq("id", done.id);
  await db().from("contacts").update({ trip_end_date: isoDaysAgo(29) }).eq("id", recent.id);
  const doneKey = (await documents(done.id))[0].storage_key;
  const recentKey = (await documents(recent.id))[0].storage_key;

  // Unfinished uploads: put in storage but never confirmed.
  const oldOrphan = `contacts/${recent.id}/${randomUUID()}.pdf`;
  const newOrphan = `contacts/${recent.id}/${randomUUID()}.pdf`;
  for (const key of [oldOrphan, newOrphan]) {
    await fetch(`${MOCK_URL}/s3/e2e-private/${key}`, { method: "PUT", body: "x", headers: { "content-type": "application/pdf" } });
  }
  for (const [key, hoursAgo] of [[oldOrphan, 25], [`${recentKey}`, 25]] as const) {
    await fetch(`${MOCK_URL}/__objects/age`, { method: "POST", body: JSON.stringify({ key: `e2e-private/${key}`, hoursAgo }) });
  }

  const { status, body } = await runCron(request, "/api/cron/lead-cleanup");
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.travelDocuments.deleted).toBeGreaterThanOrEqual(1);

  const stored = (await storedObjects()).map((o) => o.key);
  expect(await documents(done.id)).toHaveLength(0);
  expect(stored).not.toContain(`e2e-private/${doneKey}`);
  expect(await documents(recent.id)).toHaveLength(1);
  expect(stored).toContain(`e2e-private/${recentKey}`); // recorded, so never an orphan, even if old
  expect(stored).not.toContain(`e2e-private/${oldOrphan}`);
  expect(stored).toContain(`e2e-private/${newOrphan}`); // may still be uploading
  const logged = await activity("travel_documents_cleanup", done.id);
  expect(logged).toEqual([{ actor_name: "Automatic clean-up", details: { documents: 1 } }]);
});

test.describe("from a Messenger chat", () => {
  async function chatsTab(page: Page) {
    await page.goto("/admin/crm");
    const todo = page.getByTestId("messenger-todo");
    await todo.getByRole("tab", { name: /Chats not matched yet/ }).click();
    return todo;
  }

  test("someone new: Request documents adds them as a lead and makes their link", async ({ page, request }) => {
    const psid = `psid_${randomUUID().slice(0, 12)}`;
    const name = `E2E Chat Docs ${randomUUID().slice(0, 6)}`;
    await setConversations([chat(psid, name, [{ from: "customer", text: "here for my visa", minutesAgo: 3 }])]);
    await rewindMessengerSync(30);
    await runCron(request, "/api/cron/messenger-sync");

    const todo = await chatsTab(page);
    const row = todo.getByTestId("unmatched-chat").filter({ has: page.getByTestId("chat-name").getByText(name, { exact: true }) });
    await row.getByRole("button", { name: "Request documents" }).click();
    await expect(page.getByTestId("document-link")).toHaveValue(/\/upload\//);

    const { data: lead } = await db().from("contacts").select("id").eq("messenger_psid", psid).single();
    const { count } = await db().from("document_requests").select("id", { count: "exact", head: true }).eq("contact_id", lead!.id);
    expect(count).toBe(1);
  });

  test("a likely existing lead: the link goes to that lead, no new lead", async ({ page, request }) => {
    const run = randomUUID().slice(0, 6);
    const { data: lead } = await db()
      .from("contacts")
      .insert({ name: `Nina Bautista${run}`, email: `nina.${run}@example.com` })
      .select("id")
      .single();
    const psid = `psid_${randomUUID().slice(0, 12)}`;
    const chatName = `Nina Bautista${run}`;
    await setConversations([chat(psid, chatName, [{ from: "customer", text: "sending passport", minutesAgo: 3 }])]);
    await rewindMessengerSync(30);
    await runCron(request, "/api/cron/messenger-sync");

    const todo = await chatsTab(page);
    const row = todo.getByTestId("unmatched-chat").filter({ has: page.getByTestId("chat-name").getByText(chatName, { exact: true }) });
    await row.getByRole("button", { name: "Request documents" }).click();
    await expect(page.getByTestId("document-link")).toHaveValue(/\/upload\//);

    const { data: linked } = await db().from("contacts").select("messenger_psid").eq("id", lead!.id).single();
    expect(linked?.messenger_psid).toBe(psid);
    const { count: leads } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("name", chatName);
    expect(leads).toBe(1);
  });
});

test("deleting a customer removes their travel files from storage too", async ({ page, browser }) => {
  const lead = await seedLead({ name: unique("E2E Forget Docs") });
  const url = await requestLink(page, lead.id);
  await asCustomer(browser, async (customer) => {
    await customer.goto(new URL(url).pathname);
    await expect(customer.getByRole("button", { name: "Choose files" })).toBeEnabled();
    await customer.getByTestId("document-input").setInputFiles([PDF]);
    await expect(customer.getByText("1 file received.")).toBeVisible();
  });
  const key = (await documents(lead.id))[0].storage_key;

  await page.goto(`/admin/crm/${lead.id}`);
  await page.getByRole("button", { name: "Delete customer" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Customer name").fill(lead.name);
  await dialog.getByRole("button", { name: "Delete customer" }).click();
  await page.waitForURL(/\/admin\/crm$/);

  expect((await storedObjects()).map((o) => o.key)).not.toContain(`e2e-private/${key}`);
  const { count } = await db().from("document_requests").select("id", { count: "exact", head: true }).eq("contact_id", lead.id);
  expect(count).toBe(0);
});
