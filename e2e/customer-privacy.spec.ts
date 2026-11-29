import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import {
  createStaff,
  db,
  logIn,
  metaLead,
  resetMock,
  runCron,
  seedLead,
  setLeadForms,
  setUpTwoStep,
  unique,
} from "./helpers";

/**
 * Security roadmap stage 4: "Delete customer", the activity log and the
 * automatic clean-up of old Lost leads
 * (supabase/migrations/20261129120000_customer_privacy.sql).
 */

test.beforeEach(async () => {
  await resetMock();
});

async function activity(action: string, contactId: string) {
  const { data, error } = await db()
    .from("activity_log")
    .select("actor_name, details")
    .eq("action", action)
    .contains("contact_ids", [contactId]);
  if (error) throw error;
  return data;
}

async function exists(contactId: string) {
  const { count } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("id", contactId);
  return (count ?? 0) > 0;
}

test("an admin deletes a customer; the Meta sync doesn't bring them back; the log shows it", async ({ page, request }) => {
  const run = randomUUID().slice(0, 8);
  const leadgenId = `${run}-lead`;
  const form = { id: `${run}-form`, name: "E2E Privacy Form", leads: [metaLead(leadgenId, `${run}-form`, `E2E Forget ${run}`)] };
  await setLeadForms([form]);

  await test.step("the Meta lead arrives", async () => {
    const { status, body } = await runCron(request, "/api/cron/meta-leads");
    expect(status, JSON.stringify(body)).toBe(200);
  });
  const { data: inquiry } = await db().from("inquiries").select("contact_id").eq("external_id", leadgenId).single();
  const contactId = inquiry!.contact_id;
  const { data: lead } = await db().from("contacts").select("name").eq("id", contactId).single();

  // A quote and a log entry, deleted with them.
  await db().from("quotes").insert({
    contact_id: contactId,
    title: "E2E Privacy Quote",
    customer_name: lead!.name,
    price_per_pax: 1000,
    duration_label: "3D2N",
  });
  await db().from("contact_logs").insert({ contact_id: contactId, channel: "call", note: "called" });

  await test.step("opening the lead is logged once", async () => {
    await page.goto(`/admin/crm/${contactId}`);
    await expect(page.getByRole("heading", { name: lead!.name })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: lead!.name })).toBeVisible();
    const views = await activity("view_lead", contactId);
    expect(views).toHaveLength(1);
    expect(views[0].actor_name).toBe("E2E Admin");
  });

  await test.step("delete needs the name typed in", async () => {
    await page.getByRole("button", { name: "Delete customer" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("1 quote");
    const confirm = dialog.getByRole("button", { name: "Delete customer" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Customer name").fill("someone else");
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Customer name").fill(lead!.name);
    await confirm.click();
    await page.waitForURL(/\/admin\/crm$/);
    await expect(page.getByText("Customer deleted.")).toBeVisible();
  });

  await test.step("everything about them is gone, the quote too", async () => {
    expect(await exists(contactId)).toBe(false);
    const { count: inquiries } = await db()
      .from("inquiries")
      .select("id", { count: "exact", head: true })
      .eq("external_id", leadgenId);
    expect(inquiries).toBe(0);
    const { count: quotes } = await db()
      .from("quotes")
      .select("id", { count: "exact", head: true })
      .eq("title", "E2E Privacy Quote");
    expect(quotes).toBe(0);
  });

  await test.step("the next Meta sync skips the erased lead", async () => {
    const { status, body } = await runCron(request, "/api/cron/meta-leads");
    expect(status, JSON.stringify(body)).toBe(200);
    const { count } = await db()
      .from("inquiries")
      .select("id", { count: "exact", head: true })
      .eq("external_id", leadgenId);
    expect(count).toBe(0);
  });

  await test.step("the activity log page lists the deletion", async () => {
    const deletions = await activity("delete_lead", contactId);
    expect(deletions).toHaveLength(1);
    expect(deletions[0].details).toMatchObject({ quotes: 1, contact_logs: 1, inquiries: 1 });

    await page.goto("/admin/activity?action=delete_lead");
    const row = page.getByTestId("activity-row").first();
    await expect(row).toContainText("Deleted a customer");
    await expect(row).toContainText("E2E Admin");
    await expect(row).toContainText("Deleted customer");
    await expect(row).toContainText(/1 quote(?!s)/);
  });
});

test("staff can't delete customers or see the admin privacy pages", async ({ browser }) => {
  const lead = await seedLead({ name: unique("E2E Privacy Staff Lead") });
  const staff = await createStaff({ leads: { read: true, update: true, delete: true } });

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const staffPage = await context.newPage();
  try {
    await logIn(staffPage, staff.email, staff.password);
    await setUpTwoStep(staffPage);
    await staffPage.goto(`/admin/crm/${lead.id}`);
    await expect(staffPage.getByRole("heading", { name: lead.name })).toBeVisible();
    await expect(staffPage.getByRole("button", { name: "Delete customer" })).toHaveCount(0);

    await staffPage.goto("/admin/activity");
    await staffPage.waitForURL(/\/admin\/forbidden/);
    await staffPage.goto("/admin/data-cleanup");
    await staffPage.waitForURL(/\/admin\/forbidden/);
  } finally {
    await context.close();
  }
  expect(await exists(lead.id)).toBe(true);
});

test("the nightly clean-up deletes old Lost leads only once a period is chosen", async ({ page, request }) => {
  const old = await seedLead({ name: unique("E2E Old Lost"), stage: "lost", daysOld: 400, stageDaysAgo: 400 });
  const recent = await seedLead({ name: unique("E2E Recent Lost"), stage: "lost", daysOld: 400, stageDaysAgo: 30 });
  const active = await seedLead({ name: unique("E2E Old Active"), stage: "inquiry", daysOld: 400, stageDaysAgo: 400 });

  await db().from("privacy_settings").update({ lost_lead_retention_months: null }).eq("id", true);

  await test.step("off by default: nothing is deleted", async () => {
    const { status, body } = await runCron(request, "/api/cron/lead-cleanup");
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ retentionMonths: null, erased: 0 });
    expect(await exists(old.id)).toBe(true);
  });

  await test.step("an admin picks 12 months and sees the effect first", async () => {
    await page.goto("/admin/data-cleanup");
    await page.getByRole("combobox", { name: "Delete Lost leads after" }).click();
    await page.getByRole("option", { name: "12 months" }).click();
    await expect(page.getByTestId("cleanup-preview")).toContainText("would be deleted tonight");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Clean-up period saved.")).toBeVisible();
    const { data } = await db().from("privacy_settings").select("lost_lead_retention_months").single();
    expect(data?.lost_lead_retention_months).toBe(12);
  });

  await test.step("the run deletes only the lead Lost for over 12 months", async () => {
    const { status, body } = await runCron(request, "/api/cron/lead-cleanup");
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.erased).toBeGreaterThanOrEqual(1);
    expect(await exists(old.id)).toBe(false);
    expect(await exists(recent.id)).toBe(true);
    expect(await exists(active.id)).toBe(true);
    const entries = await activity("auto_cleanup", old.id);
    expect(entries).toHaveLength(1);
    expect(entries[0].actor_name).toBe("Automatic clean-up");
  });

  await db().from("privacy_settings").update({ lost_lead_retention_months: null }).eq("id", true);
  // Tidy up the leads that stayed.
  await db().from("contacts").delete().in("id", [recent.id, active.id]);
});

test("deleting a customer keeps their confirmed and cancelled SOAs as sales records, without their name", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Paying Customer") });
  const { data: sale, error } = await db()
    .from("statements")
    .insert({ contact_id: lead.id, bill_to_name: lead.name, bill_to_details: "Unit 5, Taguig", issue_date: "2026-11-01", status: "confirmed" })
    .select("id")
    .single();
  if (error) throw error;
  await db().from("statements").insert({ contact_id: lead.id, bill_to_name: lead.name, issue_date: "2026-11-02" });
  // Confirmed, then cancelled: kept too.
  const { data: cancelled } = await db()
    .from("statements")
    .insert({ contact_id: lead.id, bill_to_name: lead.name, issue_date: "2026-11-03", status: "confirmed" })
    .select("id")
    .single();
  await db().from("statements").update({ status: "cancelled", cancel_reason: "Changed plans" }).eq("id", cancelled!.id);

  await page.goto(`/admin/crm/${lead.id}`);
  await page.getByRole("button", { name: "Delete customer" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByTestId("sales-kept")).toContainText("2 sales SOAs");
  await dialog.getByLabel("Customer name").fill(lead.name);
  await dialog.getByRole("button", { name: "Delete customer" }).click();
  await page.waitForURL(/\/admin\/crm$/);

  const { data: kept } = await db()
    .from("statements")
    .select("contact_id, bill_to_name, bill_to_details, status")
    .eq("id", sale!.id)
    .single();
  expect(kept).toEqual({ contact_id: null, bill_to_name: "Erased customer", bill_to_details: null, status: "confirmed" });
  const { data: keptCancelled } = await db()
    .from("statements")
    .select("bill_to_name, status")
    .eq("id", cancelled!.id)
    .single();
  expect(keptCancelled).toEqual({ bill_to_name: "Erased customer", status: "cancelled" });
  const { count } = await db().from("statements").select("id", { count: "exact", head: true }).eq("bill_to_name", lead.name);
  expect(count).toBe(0);

  await page.goto("/admin/activity?action=delete_lead");
  await expect(page.getByTestId("activity-row").first()).toContainText("kept 2 sales SOAs without the name");
});
