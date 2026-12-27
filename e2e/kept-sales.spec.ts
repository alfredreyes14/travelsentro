import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { MOCK_URL } from "./env";
import { db, runCron, seedLead, unique } from "./helpers";

/**
 * Edge cases for deleting a customer who has sales
 * (20261201120000_keep_confirmed_sales_on_erase.sql,
 * 20261202140000_keep_cancelled_sales_on_erase.sql): confirmed sales,
 * sales confirmed then cancelled, and SOAs with receipts stay as nameless
 * sales records; everything else about the customer goes.
 */

// A month no other test uses, so the dashboard totals are this file's own.
const MONTH = { from: "2031-03-01", to: "2031-03-31", day: "2031-03-15" };

type SaleOptions = {
  contactId: string;
  name: string;
  status?: "issued" | "confirmed";
  total?: number;
  /** Acknowledgement Receipts on the statement (the receipts table). */
  receipts?: { date: string; amount: number; method?: string; reference?: string; purpose?: string }[];
  file?: string;
  quoteId?: string;
};

async function addStatement(o: SaleOptions) {
  const total = o.total ?? 1000;
  const { data, error } = await db()
    .from("statements")
    .insert({
      contact_id: o.contactId,
      bill_to_name: o.name,
      bill_to_details: "Unit 5, Taguig",
      remarks: `Call ${o.name} at 0917 123 4567`,
      issue_date: MONTH.day,
      subtotal_amount: total,
      total_amount: total,
      status: o.status ?? "confirmed",
      quote_id: o.quoteId ?? null,
      ...(o.file
        ? { kind: "previous", original_no: "OLD-77", file_storage_key: o.file, file_name: "soa.pdf", file_content_type: "application/pdf", file_size_bytes: 3 }
        : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  for (const r of o.receipts ?? []) {
    const { error: receiptError } = await db().from("receipts").insert({
      statement_id: data.id,
      receipt_date: r.date,
      amount: r.amount,
      method: r.method ?? null,
      reference: r.reference ?? null,
      purpose: r.purpose ?? null,
    });
    if (receiptError) throw receiptError;
  }
  return data.id as string;
}

async function statement(id: string) {
  const { data } = await db()
    .from("statements")
    .select("contact_id, bill_to_name, bill_to_details, remarks, original_no, status, total_amount, amount_paid, balance, file_storage_key, quote_id, deleted_at")
    .eq("id", id)
    .maybeSingle();
  return data;
}

async function deleteCustomer(page: Page, contactId: string, name: string) {
  await page.goto(`/admin/crm/${contactId}`);
  await page.getByRole("button", { name: "Delete customer" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Customer name").fill(name);
  await dialog.getByRole("button", { name: "Delete customer" }).click();
}

async function netSales(page: Page) {
  await page.goto(`/admin/dashboard?from=${MONTH.from}&to=${MONTH.to}`);
  // The tile, not the chart's table header of the same name.
  const tile = page.getByText("Net sales", { exact: true }).first().locator("..");
  await expect(tile).toBeVisible();
  return (await tile.textContent())?.trim();
}

test("the sales dashboard shows the same totals after the customer is deleted", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Dashboard Buyer") });
  // Earlier runs on the same database leave their own sales in this month.
  const empty = await netSales(page);
  await addStatement({ contactId: lead.id, name: lead.name, total: 12345 });
  const before = await netSales(page);
  expect(before).not.toBe(empty);

  await deleteCustomer(page, lead.id, lead.name);
  await page.waitForURL(/\/admin\/crm$/);

  expect(await netSales(page)).toBe(before);
});

test("a kept sale keeps amounts and receipts, but loses names, numbers and receipt references", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Receipt Buyer") });
  const id = await addStatement({
    contactId: lead.id,
    name: lead.name,
    total: 1000,
    receipts: [{ date: MONTH.day, amount: 400, method: "bank_transfer", reference: "BDO-REF-998877", purpose: `Downpayment for ${lead.name}` }],
  });
  const { data: before } = await db().from("receipts").select("receipt_no").eq("statement_id", id);

  await deleteCustomer(page, lead.id, lead.name);
  await page.waitForURL(/\/admin\/crm$/);

  const kept = await statement(id);
  expect(kept).toMatchObject({
    contact_id: null,
    bill_to_name: "Erased customer",
    bill_to_details: null,
    remarks: null,
    status: "confirmed",
    total_amount: 1000,
    amount_paid: 400,
    balance: 600,
  });
  expect(JSON.stringify(kept)).not.toContain(lead.name);
  expect(JSON.stringify(kept)).not.toContain("0917");
  const { data: receipts } = await db()
    .from("receipts")
    .select("receipt_no, receipt_date, amount, method, reference, purpose")
    .eq("statement_id", id);
  expect(receipts).toEqual([
    {
      receipt_no: before![0].receipt_no,
      receipt_date: MONTH.day,
      amount: 400,
      method: "bank_transfer",
      reference: null,
      purpose: null,
    },
  ]);
});

test("a kept sale's attached file is deleted from storage, and its original number cleared", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E File Buyer") });
  const key = `statements/${randomUUID()}.pdf`;
  await fetch(`${MOCK_URL}/s3/e2e-private/${key}`, { method: "PUT", body: "pdf", headers: { "content-type": "application/pdf" } });
  const id = await addStatement({ contactId: lead.id, name: lead.name, file: key });

  await deleteCustomer(page, lead.id, lead.name);
  await page.waitForURL(/\/admin\/crm$/);

  expect(await statement(id)).toMatchObject({ file_storage_key: null, original_no: null, bill_to_name: "Erased customer" });
  const stored = (await (await fetch(`${MOCK_URL}/__objects`)).json()) as { key: string }[];
  expect(stored.map((o) => o.key)).not.toContain(`e2e-private/${key}`);
});

test("a quote linked to a kept sale is deleted without breaking the sale", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Quote Buyer") });
  const { data: quote } = await db()
    .from("quotes")
    .insert({ contact_id: lead.id, title: "E2E Kept Sale Quote", customer_name: lead.name, price_per_pax: 1000, duration_label: "3D2N" })
    .select("id")
    .single();
  const id = await addStatement({ contactId: lead.id, name: lead.name, quoteId: quote!.id });

  await deleteCustomer(page, lead.id, lead.name);
  await expect(page.getByText("Customer deleted.")).toBeVisible();

  expect(await statement(id)).toMatchObject({ quote_id: null, status: "confirmed" });
  const { count } = await db().from("quotes").select("id", { count: "exact", head: true }).eq("id", quote!.id);
  expect(count).toBe(0);
});

test("only unconfirmed or never-confirmed cancelled SOAs: none kept as sales; they are anonymized and soft-deleted, never removed", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E No Sale") });
  const issued = await addStatement({ contactId: lead.id, name: lead.name, status: "issued" });
  const cancelled = await addStatement({ contactId: lead.id, name: lead.name, status: "issued" });
  await db().from("statements").update({ status: "cancelled", cancel_reason: "Never booked" }).eq("id", cancelled);

  await page.goto(`/admin/crm/${lead.id}`);
  await page.getByRole("button", { name: "Delete customer" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 statements (SOA)");
  await expect(dialog.getByTestId("sales-kept")).toHaveCount(0);
  await dialog.getByLabel("Customer name").fill(lead.name);
  await dialog.getByRole("button", { name: "Delete customer" }).click();
  await page.waitForURL(/\/admin\/crm$/);

  for (const id of [issued, cancelled]) {
    const row = await statement(id);
    expect(row).toMatchObject({ bill_to_name: "Erased customer", contact_id: null, remarks: null });
    expect(row!.deleted_at).not.toBeNull();
  }
});

test("the kept sale still opens on the Statements pages, as 'Erased customer'", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E SOA Page Buyer") });
  const id = await addStatement({ contactId: lead.id, name: lead.name });
  await deleteCustomer(page, lead.id, lead.name);
  await page.waitForURL(/\/admin\/crm$/);

  const res = await page.goto(`/admin/soa/${id}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByText("Erased customer").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(lead.name);

  const pdf = await page.request.get(`/admin/soa/${id}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
});

test("deleting the same customer from a second tab says it's already gone", async ({ page, context }) => {
  const lead = await seedLead({ name: unique("E2E Two Tabs") });
  await addStatement({ contactId: lead.id, name: lead.name });
  const second = await context.newPage();
  await second.goto(`/admin/crm/${lead.id}`);

  await deleteCustomer(page, lead.id, lead.name);
  await page.waitForURL(/\/admin\/crm$/);

  await second.getByRole("button", { name: "Delete customer" }).click();
  const dialog = second.getByRole("alertdialog");
  await dialog.getByLabel("Customer name").fill(lead.name);
  await dialog.getByRole("button", { name: "Delete customer" }).click();
  await expect(second.getByText("That customer was already deleted.")).toBeVisible();

  const { count } = await db().from("statements").select("id", { count: "exact", head: true }).eq("bill_to_name", "Erased customer").eq("issue_date", MONTH.day);
  expect(count).toBeGreaterThanOrEqual(1);
});

test("the nightly Lost-lead clean-up keeps a sale (confirmed then cancelled) without the name", async ({ request }) => {
  const lead = await seedLead({ name: unique("E2E Lost Buyer"), stage: "lost", daysOld: 500, stageDaysAgo: 500 });
  const id = await addStatement({ contactId: lead.id, name: lead.name });
  await db().from("statements").update({ status: "cancelled", cancel_reason: "Refunded" }).eq("id", id);

  await db().from("privacy_settings").update({ lost_lead_retention_months: 12 }).eq("id", true);
  try {
    const { status, body } = await runCron(request, "/api/cron/lead-cleanup");
    expect(status, JSON.stringify(body)).toBe(200);
  } finally {
    await db().from("privacy_settings").update({ lost_lead_retention_months: null }).eq("id", true);
  }

  const { count } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("id", lead.id);
  expect(count).toBe(0);
  expect(await statement(id)).toMatchObject({ bill_to_name: "Erased customer", status: "cancelled", contact_id: null });
  const { data: log } = await db().from("activity_log").select("actor_name, details").eq("action", "auto_cleanup").contains("contact_ids", [lead.id]);
  expect(log).toEqual([expect.objectContaining({ actor_name: "Automatic clean-up", details: expect.objectContaining({ statements_kept: 1 }) })]);
});
