import { inflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

import { db, mockRequests, resetMock, seedLead, unique } from "./helpers";
import { formatSoaNo } from "../lib/soa/soa-number";
import { formatReceiptNo } from "../lib/receipts/receipt-number";

/**
 * Acknowledgement Receipts (ARs) are their own records: made in the
 * Receipts module, each for one SOA, numbered <2-digit year>-100001 (one count, never reset). A receipt
 * shows only its own payment (never the SOA total or balance), on half a
 * short bond sheet; the SOA counts its receipts as paid.
 */

const DAY = "2026-11-02";

/** Last two digits of a year, as in AR/SOA numbers (2026 -> "26"). */
const yy = (year: number) => String(year % 100).padStart(2, "0");

async function addSoa(o: { name: string; total: number; previous?: boolean; contactId?: string }) {
  const { data, error } = await db()
    .from("statements")
    .insert({
      bill_to_name: o.name,
      contact_id: o.contactId ?? null,
      bill_to_details: "client@example.com",
      issue_date: DAY,
      subtotal_amount: o.total,
      total_amount: o.total,
      ...(o.previous
        ? { kind: "previous", original_no: "OLD-2025-0142" }
        : {
            kind: "generated",
            line_items: [{ description: "Boracay 3D2N", quantity: 1, unitPrice: o.total }],
          }),
    })
    .select("id, soa_no")
    .single();
  if (error) throw error;
  return data as { id: string; soa_no: string };
}

async function addReceipt(
  statementId: string,
  o: { amount: number; date?: string; method?: string; reference?: string; purpose?: string }
) {
  const { data, error } = await db()
    .from("receipts")
    .insert({
      statement_id: statementId,
      receipt_date: o.date ?? DAY,
      amount: o.amount,
      method: o.method ?? null,
      reference: o.reference ?? null,
      purpose: o.purpose ?? null,
    })
    .select("id, receipt_no")
    .single();
  if (error) throw error;
  return data as { id: string; receipt_no: string };
}

async function paid(statementId: string) {
  const { data } = await db()
    .from("statements")
    .select("amount_paid, balance")
    .eq("id", statementId)
    .single();
  return data;
}

/** Receipts first: an SOA with receipts can't be deleted. */
async function cleanUp(...statementIds: string[]) {
  await db().from("receipts").delete().in("statement_id", statementIds);
  await db().from("statements").delete().in("id", statementIds);
}

/** WinAnsi bytes as text; only the en dash differs from Latin-1 in what we print. */
function winAnsi(bytes: Buffer): string {
  return Array.from(bytes, (b) => (b === 0x96 ? "–" : String.fromCharCode(b))).join("");
}

/**
 * The receipt PDF's page count, page size and text (one line per text run).
 * Text is read from the compressed content streams: react-pdf writes each
 * run as hex strings inside BT ... ET.
 */
function readPdf(pdf: Buffer) {
  const raw = pdf.toString("latin1");
  const box = raw.match(/\/MediaBox\s*\[([^\]]+)\]/)?.[1].trim().split(/\s+/).map(Number) ?? [];
  const pages = raw.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
  const lines: string[] = [];
  const streams = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streams.exec(raw))) {
    const start = m.index + m[0].length;
    let content: string;
    try {
      content = inflateSync(pdf.subarray(start, raw.indexOf("endstream", start))).toString("latin1");
    } catch {
      continue;
    }
    for (const block of content.match(/BT[\s\S]*?ET/g) ?? []) {
      const hex = block.match(/<([0-9a-fA-F]*)>/g) ?? [];
      lines.push(hex.map((h) => winAnsi(Buffer.from(h.slice(1, -1), "hex"))).join(""));
    }
  }
  return { pages, width: box[2], height: box[3], text: lines.join("\n") };
}

type ResendBody = {
  subject: string;
  attachments: Array<{ filename: string; content: string | { type: "Buffer"; data: number[] } }>;
};

async function lastReceipt() {
  const sent = (await mockRequests()).filter((r) => r.path === "/resend/emails");
  const body = sent.at(-1)!.body as ResendBody;
  const { content, filename } = body.attachments[0];
  const pdf = typeof content === "string" ? Buffer.from(content, "base64") : Buffer.from(content.data);
  return { subject: body.subject, filename, ...readPdf(pdf) };
}

async function receiptEmailCount(): Promise<number> {
  return (await mockRequests()).filter((r) => r.path === "/resend/emails").length;
}

/** Emails the receipt open on the page; returns the sent PDF. */
async function emailReceipt(page: Page, receiptNo: string) {
  const before = await receiptEmailCount();
  await page.getByRole("button", { name: "Email" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("To").fill("customer@example.com");
  await dialog.getByRole("button", { name: "Send receipt" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(receiptEmailCount).toBe(before + 1);
  await expect(page.getByText(`${formatReceiptNo(receiptNo)} sent to customer@example.com.`).first()).toBeVisible();
  return lastReceipt();
}

async function pickSoa(page: Page, soaNo: string) {
  await page.getByPlaceholder("Search by SOA no. or name...").fill(soaNo);
  await page.getByRole("option", { name: new RegExp(`^${formatSoaNo(soaNo)} ·`) }).click();
}

test("a receipt is made in the Receipts module for an SOA, and shows only the amount paid", async ({ page }) => {
  await resetMock();
  const soa = await addSoa({ name: unique("AR Only Paid"), total: 100000 });

  await page.goto("/admin/receipts/new");
  await pickSoa(page, soa.soa_no);
  await page.getByLabel("Date received").fill(DAY);
  await page.getByLabel("Amount").fill("10000");
  await page.getByRole("combobox", { name: "Method" }).click();
  await page.getByRole("option", { name: "GCash" }).click();
  await page.getByLabel("Reference (optional)").fill("GC-555");
  await page.getByLabel("For (optional)").fill("  Downpayment – Boracay 3D2N  ");
  // 100,000 less this 10,000.
  await expect(page.getByText("₱90,000.00")).toBeVisible();
  await page.getByRole("button", { name: "Create Receipt" }).click();
  await page.waitForURL(/\/admin\/receipts\/[0-9a-f-]{36}$/);

  const { data: receipt } = await db()
    .from("receipts")
    .select("receipt_no, purpose, method, reference")
    .eq("statement_id", soa.id)
    .single();
  expect(receipt).toMatchObject({ purpose: "Downpayment – Boracay 3D2N", method: "gcash", reference: "GC-555" });
  expect(receipt!.receipt_no).toMatch(/^26-\d{6,}$/);
  expect(await paid(soa.id)).toEqual({ amount_paid: 10000, balance: 90000 });

  const pdf = await emailReceipt(page, receipt!.receipt_no);
  expect(pdf.subject).toBe(`Acknowledgement Receipt ${receipt!.receipt_no} – TravelSentro`);
  expect(pdf.filename).toBe(`${formatReceiptNo(receipt!.receipt_no)}.pdf`);

  // Half a short bond sheet, landscape, one page.
  expect(pdf).toMatchObject({ pages: 1, width: 612, height: 396 });

  expect(pdf.text).toContain("ACKNOWLEDGEMENT RECEIPT");
  expect(pdf.text).toContain(receipt!.receipt_no);
  expect(pdf.text).toContain(soa.soa_no);
  expect(pdf.text).toContain("AMOUNT RECEIVED");
  expect(pdf.text).toContain("PHP 10,000.00");
  expect(pdf.text).toContain("Ten Thousand Pesos Only");
  expect(pdf.text).toContain("Downpayment – Boracay 3D2N");
  expect(pdf.text).toContain("GCash · Ref GC-555");

  // Nothing about the rest of the bill.
  expect(pdf.text).not.toMatch(/BALANCE|Total amount|paid to date/i);
  expect(pdf.text).not.toContain("100,000");
  expect(pdf.text).not.toContain("90,000");

  await cleanUp(soa.id);
});

test("a bare receipt has no For or Paid by line, and centavos print as /100", async ({ page }) => {
  await resetMock();
  const soa = await addSoa({ name: unique("AR Bare"), total: 50000 });
  const receipt = await addReceipt(soa.id, { amount: 10500.5 });

  await page.goto(`/admin/receipts/${receipt.id}`);
  const pdf = await emailReceipt(page, receipt.receipt_no);
  expect(pdf.text).toContain("PHP 10,500.50");
  expect(pdf.text).toContain("Ten Thousand Five Hundred Pesos and 50/100 Only");
  expect(pdf.text).not.toMatch(/^For$/m);
  expect(pdf.text).not.toContain("Paid by");

  await cleanUp(soa.id);
});

test("receipt numbers start with the year and keep counting across years", async () => {
  const year = 2100 + Math.floor(Math.random() * 800);
  const soa = await addSoa({ name: unique("AR Numbering"), total: 1000 });
  // SOA numbers follow the same rule, by the year the SOA is made.
  expect(soa.soa_no).toMatch(/^\d{2}-\d{6,}$/);

  const first = await addReceipt(soa.id, { amount: 1, date: `${year}-03-01` });
  const second = await addReceipt(soa.id, { amount: 2, date: `${year}-12-31` });
  const nextYear = await addReceipt(soa.id, { amount: 3, date: `${year + 1}-01-01` });
  const [a, b, c] = [first, second, nextYear].map((r) => r.receipt_no.split("-"));
  expect([a[0], b[0], c[0]]).toEqual([yy(year), yy(year), yy(year + 1)]);
  // One running count for every year (other tests may add ARs in between).
  expect(Number(a[1])).toBeGreaterThanOrEqual(100001);
  expect(Number(b[1])).toBeGreaterThan(Number(a[1]));
  expect(Number(c[1])).toBeGreaterThan(Number(b[1]));
  expect(await paid(soa.id)).toEqual({ amount_paid: 6, balance: 994 });

  // The number is for its year: the date can move within it, not out of it.
  const within = await db().from("receipts").update({ receipt_date: `${year}-06-30` }).eq("id", first.id);
  expect(within.error).toBeNull();
  const out = await db().from("receipts").update({ receipt_date: `${year + 1}-01-02` }).eq("id", first.id);
  expect(out.error?.message).toContain(`receipt date must stay in ${year}`);
  const renumber = await db().from("receipts").update({ receipt_no: "X" }).eq("id", first.id).select("receipt_no").single();
  expect(renumber.data?.receipt_no).toBe(first.receipt_no);

  await cleanUp(soa.id);
});

test("an AR moves only between SOAs for the same customer, and every move is logged", async ({ page }) => {
  const customer = await seedLead({ name: unique("AR Link"), inquiry: false });
  // Same name, own email (a contact needs an email, phone or Messenger).
  const otherCustomer = await seedLead({
    name: customer.name,
    email: `${unique("other").replace(" ", ".")}@example.com`,
    inquiry: false,
  });
  const from = await addSoa({ name: customer.name, total: 10000, contactId: customer.id });
  const to = await addSoa({ name: customer.name, total: 20000, contactId: customer.id });
  // Same name, but another customer in the CRM.
  const other = await addSoa({ name: customer.name, total: 500, contactId: otherCustomer.id });
  const receipt = await addReceipt(from.id, { amount: 3000, purpose: "Downpayment" });
  const otherReceipt = await addReceipt(other.id, { amount: 100 });
  expect(await paid(from.id)).toEqual({ amount_paid: 3000, balance: 7000 });

  await page.goto(`/admin/soa/${to.id}`);
  await expect(page.getByText("No receipts for this statement yet.")).toBeVisible();
  // Another customer's receipt isn't offered.
  await page.getByPlaceholder("Search by receipt no., SOA or name...").fill(otherReceipt.receipt_no);
  await expect(page.getByText("No receipts found.")).toBeVisible();
  await page.getByPlaceholder("Search by receipt no., SOA or name...").clear();
  await page.getByPlaceholder("Search by receipt no., SOA or name...").fill(receipt.receipt_no);
  await page.getByRole("option", { name: new RegExp(`^${formatReceiptNo(receipt.receipt_no)} ·`) }).click();
  await expect(page.getByText(`${formatReceiptNo(receipt.receipt_no)} moves from ${formatSoaNo(from.soa_no)} to this statement`)).toBeVisible();
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText(`${formatReceiptNo(receipt.receipt_no)} linked to this statement.`)).toBeVisible();
  await expect(page.getByRole("link", { name: receipt.receipt_no })).toBeVisible();
  // 20,000 less 3,000, in the summary.
  await expect(page.getByText("₱17,000.00")).toBeVisible();

  expect(await paid(to.id)).toEqual({ amount_paid: 3000, balance: 17000 });
  expect(await paid(from.id)).toEqual({ amount_paid: 0, balance: 10000 });

  // And back again from the receipt's own page.
  await page.goto(`/admin/receipts/${receipt.id}`);
  await page.getByPlaceholder("Search by SOA no. or name...").clear();
  await pickSoa(page, from.soa_no);
  await expect(page.getByText(`Saving moves this payment to ${formatSoaNo(from.soa_no)}.`)).toBeVisible();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText(`${formatReceiptNo(receipt.receipt_no)} saved.`)).toBeVisible();
  expect(await paid(from.id)).toEqual({ amount_paid: 3000, balance: 7000 });
  expect(await paid(to.id)).toEqual({ amount_paid: 0, balance: 20000 });

  // Both moves are on record, newest first.
  await page.reload();
  const history = page.locator("[data-slot='card']").filter({ hasText: "Move history" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("listitem").first()).toContainText(`Moved from ${formatSoaNo(to.soa_no)} to ${formatSoaNo(from.soa_no)}`);
  await expect(history.getByRole("listitem").last()).toContainText(`Moved from ${formatSoaNo(from.soa_no)} to ${formatSoaNo(to.soa_no)}`);
  const { data: moves } = await db()
    .from("receipt_moves")
    .select("from_statement_id, to_statement_id, moved_by")
    .eq("receipt_id", receipt.id)
    .order("moved_at");
  expect(moves).toEqual([
    { from_statement_id: from.id, to_statement_id: to.id, moved_by: expect.any(String) },
    { from_statement_id: to.id, to_statement_id: from.id, moved_by: expect.any(String) },
  ]);

  // The receipt's own page offers only this customer's SOAs.
  await page.getByPlaceholder("Search by SOA no. or name...").clear();
  await page.getByPlaceholder("Search by SOA no. or name...").fill(other.soa_no);
  await expect(page.getByText("No statements found.")).toBeVisible();

  await cleanUp(from.id, to.id, other.id);
  await db().from("contacts").delete().in("id", [customer.id, otherCustomer.id]);
});

test("an SOA with receipts can't be deleted", async ({ page }) => {
  const name = unique("AR Keep SOA");
  const soa = await addSoa({ name, total: 1000 });
  await addReceipt(soa.id, { amount: 100 });

  await page.goto("/admin/soa");
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(/^This statement has acknowledgement receipts, so it can't be deleted\./).first()).toBeVisible();
  const { data } = await db().from("statements").select("id, deleted_at").eq("id", soa.id);
  expect(data).toEqual([{ id: soa.id, deleted_at: null }]);

  await cleanUp(soa.id);
});

test("receipts can't be deleted; deleting an SOA is a soft delete: kept on record, read-only, and restorable", async ({ page }) => {
  const name = unique("AR Soft Delete");
  const soa = await addSoa({ name, total: 1000 });
  const receipt = await addReceipt(soa.id, { amount: 400 });

  // A receipt on an SOA has no Delete button.
  await page.goto("/admin/receipts");
  const row = page.getByRole("row").filter({ hasText: receipt.receipt_no });
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: "Delete" })).toHaveCount(0);

  // A receipt deleted before that rule stays deleted and stops counting.
  await db().from("receipts").update({ deleted_at: new Date().toISOString() }).eq("id", receipt.id);
  expect(await paid(soa.id)).toEqual({ amount_paid: 0, balance: 1000 });

  // Now the SOA can be deleted too.
  await page.goto("/admin/soa");
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(`${formatSoaNo(soa.soa_no)} deleted.`)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
  const { data: deletedSoa } = await db().from("statements").select("deleted_at").eq("id", soa.id).single();
  expect(deletedSoa!.deleted_at).not.toBeNull();

  // A deleted SOA opens read-only.
  await page.goto(`/admin/soa/${soa.id}`);
  await expect(page.getByText(/^Deleted .+/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Changes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);

  // Its receipt can't come back before the SOA does.
  await page.goto(`/admin/receipts/${receipt.id}`);
  await expect(page.getByRole("button", { name: "Save Changes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Email" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Its statement is deleted. Restore the statement first.")).toBeVisible();

  // Restore the SOA from the Deleted filter, then the receipt.
  await page.goto("/admin/soa");
  await page.getByRole("button", { name: /^Deleted \(\d+\)$/ }).click();
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText(`${formatSoaNo(soa.soa_no)} restored.`)).toBeVisible();

  await page.goto("/admin/receipts");
  await page.getByRole("button", { name: /^Deleted \(\d+\)$/ }).click();
  await page.getByRole("row").filter({ hasText: receipt.receipt_no }).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText(`${formatReceiptNo(receipt.receipt_no)} restored.`)).toBeVisible();

  const { data: restored } = await db().from("receipts").select("deleted_at, deleted_by").eq("id", receipt.id).single();
  expect(restored).toEqual({ deleted_at: null, deleted_by: null });
  expect(await paid(soa.id)).toEqual({ amount_paid: 400, balance: 600 });

  await cleanUp(soa.id);
});

test("the SOA PDF lists its receipts as payments", async ({ page }) => {
  const soa = await addSoa({ name: unique("AR On SOA"), total: 30000 });
  const a = await addReceipt(soa.id, { amount: 5000, date: "2026-11-01", method: "gcash" });
  const b = await addReceipt(soa.id, { amount: 2500, date: "2026-11-03" });

  const response = await page.request.get(`/admin/soa/${soa.id}/pdf`);
  expect(response.ok()).toBe(true);
  const pdf = readPdf(Buffer.from(await response.body()));
  // "AR" and its number are joined by a non-breaking space so they never wrap apart.
  const text = pdf.text.replace(/\u00A0/g, " ");
  expect(text).toContain("PAYMENTS RECEIVED");
  expect(text).toContain(`November 1, 2026 · AR ${a.receipt_no} · GCash`);
  expect(text).toContain(`November 3, 2026 · AR ${b.receipt_no}`);
  expect(text).toContain("PHP 22,500.00");

  await cleanUp(soa.id);
});

test("the For field stops at 200 characters", async ({ page }) => {
  // The form only shows when there is an SOA to make a receipt for.
  const soa = await addSoa({ name: unique("AR Long For"), total: 1000 });
  await page.goto(`/admin/receipts/new?soa=${soa.id}`);
  const field = page.getByLabel("For (optional)");
  await field.fill("x".repeat(250));
  await expect(field).toHaveValue("x".repeat(200));

  await cleanUp(soa.id);
});

test("a previous SOA's receipt shows its original number, and a long receipt still fits one page", async ({ page }) => {
  await resetMock();
  const longFor =
    "Second installment – Japan 5D4N group tour for 12 pax, including visa processing " +
    "and travel insurance for all travellers in the group, booked through the Makati office";
  const soa = await addSoa({
    name: unique("AR Previous ABC Corporation Travel Department"),
    total: 2500000,
    previous: true,
  });
  const receipt = await addReceipt(soa.id, {
    amount: 1234567.89,
    method: "bank_transfer",
    reference: "BDO-REF-998877665544",
    purpose: longFor,
  });

  await page.goto(`/admin/receipts/${receipt.id}`);
  const pdf = await emailReceipt(page, receipt.receipt_no);
  expect(pdf).toMatchObject({ pages: 1, width: 612, height: 396 });
  expect(pdf.text).toContain("OLD-2025-0142");
  expect(pdf.text).toContain("PHP 1,234,567.89");
  // The words wrap across lines, so check them with line breaks taken out.
  const flat = pdf.text.replace(/\s+/g, " ");
  expect(flat).toContain(
    "One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven Pesos and 89/100 Only"
  );
  expect(flat).toContain("booked through the Makati office");
  expect(pdf.text).not.toContain("2,500,000");
  expect(pdf.text).not.toMatch(/BALANCE/);

  await cleanUp(soa.id);
});
