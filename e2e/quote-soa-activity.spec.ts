import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  contact,
  daysAgo,
  db,
  resetMock,
  runCron,
  seedLead,
  sentEmails,
  setUpTwoStep,
  createStaff,
  unique,
} from "./helpers";
import { formatSoaNo } from "../lib/soa/soa-number";

/**
 * Quotes and SOA emails in a lead's Activity, SOA emails counting as a
 * contact, and the combined "Add older SOA" button.
 */

test.beforeEach(async () => {
  await resetMock();
});

async function seedQuote(title: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await db()
    .from("quotes")
    .insert({ title, price_per_pax: 15000, duration_label: "3D2N", ...extra })
    .select("id, quote_no, contact_linked_at")
    .single();
  if (error) throw error;
  return data as { id: string; quote_no: string; contact_linked_at: string | null };
}

async function seedSoa(billTo: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await db()
    .from("statements")
    .insert({ bill_to_name: billTo, ...extra })
    .select("id, soa_no")
    .single();
  if (error) throw error;
  return data as { id: string; soa_no: string };
}

async function seedSoaEmail(statementId: string, status: "sent" | "failed", createdAt = new Date().toISOString()) {
  const { error } = await db().from("statement_emails").insert({
    statement_id: statementId,
    sent_to: "someone@example.com",
    subject: `E2E subject ${status}`,
    status,
    sent_by_name: "E2E Seeder",
    created_at: createdAt,
  });
  if (error) throw error;
}

const activity = (page: Page) => page.locator("ol > li");

/** Logs a fresh staff account in, in its own browser context. */
async function staffPage(browser: Browser, permissions: Record<string, Record<string, boolean>>) {
  const staff = await createStaff(permissions);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(staff.email);
  await page.getByLabel("Password").fill(staff.password);
  await page.getByRole("button", { name: "Log In" }).click();
  await setUpTwoStep(page);
  return {
    page,
    close: async () => {
      await context.close();
      await db().auth.admin.deleteUser(staff.id);
    },
  };
}

test("linking a quote adds a dated entry to Activity, and unlinking removes it", async ({ page }) => {
  const lead = await seedLead({ stage: "inquiry" });
  const title = unique("E2E Boracay");
  // Made a month ago, linked today: Activity shows today.
  const quote = await seedQuote(title, { created_at: daysAgo(30) });
  expect(quote.contact_linked_at).toBeNull();

  await page.goto(`/admin/crm/${lead.id}`);
  await expect(activity(page).filter({ hasText: "Quote linked" })).toHaveCount(0);

  await page.getByRole("button", { name: "Link existing" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder(/Search by quote number/).fill(title);
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText(`${quote.quote_no} linked.`)).toBeVisible();

  const entry = activity(page).filter({ hasText: "Quote linked" });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(quote.quote_no);
  await expect(entry).toContainText(title);
  await expect(entry).toContainText("₱15,000");
  await expect(entry).toContainText("Linked by E2E Admin");
  await expect(entry).toContainText(/less than a minute ago|1 minute ago/);
  // Linking a quote still moves the lead to Quotation.
  expect((await contact(lead.id)).stage).toBe("quotation");

  // Linking isn't contact with the customer.
  await expect(page.getByText("Not contacted yet")).toBeVisible();

  await test.step("unlink: the entry goes, the link date is cleared", async () => {
    const quotesCard = page
      .locator("[data-slot='card']")
      .filter({ has: page.getByText("Quotes", { exact: true }) });
    await quotesCard.getByRole("button", { name: "Unlink" }).click();
    await expect(page.getByText(`${quote.quote_no} unlinked.`)).toBeVisible();
    await expect(activity(page).filter({ hasText: "Quote linked" })).toHaveCount(0);
    const { data } = await db()
      .from("quotes")
      .select("contact_linked_at, contact_linked_by_name")
      .eq("id", quote.id)
      .single();
    expect(data).toEqual({ contact_linked_at: null, contact_linked_by_name: null });
  });
});

test("a quote created for the lead counts as linked; editing it keeps the link date", async ({ page }) => {
  const lead = await seedLead({ stage: "inquiry" });
  const quote = await seedQuote(unique("E2E Siargao"), { contact_id: lead.id });
  expect(quote.contact_linked_at).not.toBeNull();

  const { data: edited, error } = await db()
    .from("quotes")
    .update({ title: "E2E Siargao (edited)" })
    .eq("id", quote.id)
    .select("contact_linked_at")
    .single();
  expect(error).toBeNull();
  expect(edited!.contact_linked_at).toBe(quote.contact_linked_at);

  await page.goto(`/admin/crm/${lead.id}`);
  const entry = activity(page).filter({ hasText: "Quote linked" });
  await expect(entry).toContainText("E2E Siargao (edited)");
  // Made by the service role (no staff member): a neutral name.
  await expect(entry).toContainText("Linked by a staff member");
});

test("emailing an SOA adds it to Activity and counts as the last contact", async ({ page }) => {
  const lead = await seedLead({ stage: "confirmation" });
  const soa = await seedSoa(lead.name, { contact_id: lead.id, total_amount: 0 });

  await page.goto(`/admin/soa/${soa.id}`);
  await page.getByRole("button", { name: "Email", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("To")).toHaveValue(lead.email!);
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(`${formatSoaNo(soa.soa_no)} sent to ${lead.email}.`)).toBeVisible({ timeout: 30_000 });

  await page.goto(`/admin/crm/${lead.id}`);
  const entry = activity(page).filter({ hasText: "SOA emailed" });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(`SOA emailed to ${lead.email}`);
  await expect(entry).toContainText(formatSoaNo(soa.soa_no));
  await expect(entry).toContainText("Sent by E2E Admin");
  await expect(entry).not.toContainText("Failed to send");
  await expect(page.getByText(/Last contacted .* ago \(SOA email,/)).toBeVisible();

  await test.step("the Leads list shows it as the last contact too", async () => {
    const { data } = await db()
      .from("contact_last_activity")
      .select("last_contacted_at")
      .eq("contact_id", lead.id)
      .single();
    // The service role reads the view too (crons, scripts).
    expect(data?.last_contacted_at).not.toBeNull();
  });
});

test("a failed SOA email shows as failed and isn't a contact", async ({ page }) => {
  const lead = await seedLead();
  const soa = await seedSoa(lead.name, { contact_id: lead.id });
  await seedSoaEmail(soa.id, "failed");

  await page.goto(`/admin/crm/${lead.id}`);
  const entry = activity(page).filter({ hasText: "SOA emailed" });
  await expect(entry).toContainText("Failed to send");
  await expect(page.getByText("Not contacted yet")).toBeVisible();
});

test("an older SOA's emails show once it is linked, and an SOA can't be unlinked", async ({ page }) => {
  const lead = await seedLead();
  const billTo = unique("E2E Bill To");
  // Emailed a week ago, before anyone linked it to the lead.
  const soa = await seedSoa(billTo);
  await seedSoaEmail(soa.id, "sent", daysAgo(7));

  await page.goto(`/admin/crm/${lead.id}`);
  await expect(activity(page).filter({ hasText: "SOA emailed" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add older SOA" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Add an older SOA" })).toBeVisible();
  await dialog.getByPlaceholder(/Search by SOA number/).fill(billTo);
  await expect(dialog.getByText(formatSoaNo(soa.soa_no))).toBeVisible();
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText(`${formatSoaNo(soa.soa_no)} linked.`)).toBeVisible();

  const entry = activity(page).filter({ hasText: "SOA emailed" });
  await expect(entry).toContainText("7 days ago");
  await expect(page.getByText(/Last contacted 7 days ago \(SOA email,/)).toBeVisible();

  // Every SOA is for a customer: once linked, it stays linked.
  const soaCard = page.locator("[data-slot='card']").filter({ hasText: "Statements of Account" });
  await expect(soaCard.getByText(formatSoaNo(soa.soa_no))).toBeVisible();
  await expect(soaCard.getByRole("button", { name: "Unlink" })).toHaveCount(0);

  // Linking it is logged on the SOA.
  await page.goto(`/admin/soa/${soa.id}`);
  const history = page.locator("[data-slot='card']").filter({ hasText: "Customer history" });
  await expect(history.getByRole("listitem")).toContainText(`Changed from no customer to ${lead.name}`);
});

test("Add older SOA: search first, record a previous SOA if it isn't there", async ({ page }) => {
  const lead = await seedLead();
  await page.goto(`/admin/crm/${lead.id}`);
  const soaCard = page.locator("[data-slot='card']").filter({ hasText: "Statements of Account" });
  await expect(soaCard.getByRole("button", { name: "Link existing" })).toHaveCount(0);
  await expect(soaCard.getByRole("button", { name: "Add previous SOA" })).toHaveCount(0);

  await soaCard.getByRole("button", { name: "Add older SOA" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder(/Search by SOA number/).fill(unique("no such SOA"));
  await expect(dialog.getByText("No SOAs match your search.")).toBeVisible();
  await expect(dialog.getByText("Not in the list?")).toBeVisible();

  await dialog.getByRole("button", { name: "Record a previous SOA" }).click();
  await page.waitForURL(new RegExp(`/admin/soa/new\\?kind=previous&contactId=${lead.id}$`));
  await expect(page.getByRole("heading", { name: "Add Previous SOA" })).toBeVisible();
});

test("an SOA email holds the automatic follow-up for a day", async ({ request }) => {
  // Two leads at Quotation, both due for their first quote follow-up.
  const held = await seedLead({ stage: "quotation", daysOld: 3 });
  const control = await seedLead({ stage: "quotation", daysOld: 3 });

  const soa = await seedSoa(held.name, { contact_id: held.id });
  await seedSoaEmail(soa.id, "sent", new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString());
  // A failed send is no contact: it must not hold anything.
  const failedLead = await seedLead({ stage: "quotation", daysOld: 3 });
  const failedSoa = await seedSoa(failedLead.name, { contact_id: failedLead.id });
  await seedSoaEmail(failedSoa.id, "failed");

  const { status, body } = await runCron(request, "/api/cron/follow-ups");
  expect(status, JSON.stringify(body)).toBe(200);

  const to = (await sentEmails()).map((e) => e.to);
  expect(to).toContain(control.email);
  expect(to).toContain(failedLead.email);
  expect(to).not.toContain(held.email);
});

test("staff permissions: the SOA date counts for everyone, the buttons follow SOA rights", async ({ browser }) => {
  const lead = await seedLead();
  const soa = await seedSoa(lead.name, { contact_id: lead.id });
  await seedSoaEmail(soa.id, "sent", daysAgo(2));

  await test.step("Leads View only: no SOA card or SOA entries, but the last contact counts it", async () => {
    const staff = await staffPage(browser, { leads: { read: true } });
    try {
      await staff.page.goto(`/admin/crm/${lead.id}`);
      await expect(staff.page.getByText(/Last contacted 2 days ago \(SOA email,/)).toBeVisible();
      await expect(
        staff.page.locator("[data-slot='card']").filter({ hasText: "Statements of Account" })
      ).toHaveCount(0);
      await expect(staff.page.locator("ol > li").filter({ hasText: "SOA emailed" })).toHaveCount(0);
    } finally {
      await staff.close();
    }
  });

  await test.step("SOA Edit without Create: the dialog has no 'Record a previous SOA'", async () => {
    const staff = await staffPage(browser, { leads: { read: true }, soa: { read: true, update: true } });
    try {
      await staff.page.goto(`/admin/crm/${lead.id}`);
      await expect(staff.page.getByRole("button", { name: "New SOA" })).toHaveCount(0);
      await staff.page.getByRole("button", { name: "Add older SOA" }).click();
      const dialog = staff.page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Add an older SOA" })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Record a previous SOA" })).toHaveCount(0);
      // SOA View: the email shows in Activity.
      await expect(staff.page.locator("ol > li").filter({ hasText: "SOA emailed" })).toHaveCount(1);
    } finally {
      await staff.close();
    }
  });

  await test.step("SOA Create without Edit: Add older SOA goes straight to the form", async () => {
    const staff = await staffPage(browser, { leads: { read: true }, soa: { read: true, create: true } });
    try {
      await staff.page.goto(`/admin/crm/${lead.id}`);
      await staff.page.getByRole("button", { name: "Add older SOA" }).click();
      await staff.page.waitForURL(new RegExp(`/admin/soa/new\\?kind=previous&contactId=${lead.id}$`));
    } finally {
      await staff.close();
    }
  });
});
