import { inflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

import { db, mockRequests, resetMock, unique } from "./helpers";

/**
 * Acknowledgement Receipts: one per payment, showing only that payment
 * (never the SOA total or balance), on half a short bond sheet.
 */

type Payment = {
  id: string;
  date: string;
  amount: number;
  method?: string;
  reference?: string;
  purpose?: string;
};

const DAY = "2026-11-02";

async function addSoa(o: { name: string; total: number; payments: Payment[]; previous?: boolean }) {
  const paid = o.payments.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) / 100;
  const { data, error } = await db()
    .from("statements")
    .insert({
      bill_to_name: o.name,
      bill_to_details: "client@example.com",
      issue_date: DAY,
      subtotal_amount: o.total,
      total_amount: o.total,
      payments: o.payments,
      amount_paid: paid,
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

async function storedPayments(id: string): Promise<Payment[]> {
  const { data } = await db().from("statements").select("payments").eq("id", id).single();
  return data!.payments as Payment[];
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

/**
 * Sends (or resends) the receipt for the payment at `index`. Returns its
 * number, read from the email (an earlier send's toast may still be up).
 */
async function sendReceipt(page: Page, index: number): Promise<string> {
  const before = await receiptEmailCount();
  await page.getByRole("button", { name: /^(Send|Resend) receipt$/ }).nth(index).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("To").fill("customer@example.com");
  await dialog.getByRole("button", { name: "Send receipt" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(receiptEmailCount).toBe(before + 1);
  const { subject } = await lastReceipt();
  const receiptNo = subject.match(/AR-\d{6}/)![0];
  await expect(page.getByText(`Receipt ${receiptNo} sent to customer@example.com.`).first()).toBeVisible();
  return receiptNo;
}

test("a receipt shows only the amount paid, in figures and words, with what it was for", async ({ page }) => {
  await resetMock();
  const soa = await addSoa({
    name: unique("AR Only Paid"),
    total: 100000,
    payments: [{ id: "p1", date: DAY, amount: 10000, method: "gcash", reference: "GC-555" }],
  });

  // "For" is typed on the SOA, trimmed when saved.
  await page.goto(`/admin/soa/${soa.id}`);
  await page.getByLabel("For (optional)").fill("  Downpayment – Boracay 3D2N  ");
  await expect(page.getByText("Save to send a receipt")).toBeVisible();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Save to send a receipt")).toHaveCount(0);
  expect((await storedPayments(soa.id))[0]).toMatchObject({ purpose: "Downpayment – Boracay 3D2N" });

  const receiptNo = await sendReceipt(page, 0);
  const pdf = await lastReceipt();
  expect(pdf.subject).toBe(`Acknowledgement Receipt ${receiptNo} – TravelSentro`);
  expect(pdf.filename).toBe(`${receiptNo}.pdf`);

  // Half a short bond sheet, landscape, one page.
  expect(pdf).toMatchObject({ pages: 1, width: 612, height: 396 });

  expect(pdf.text).toContain("ACKNOWLEDGEMENT RECEIPT");
  expect(pdf.text).toContain(receiptNo);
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

  await db().from("statements").delete().eq("id", soa.id);
});

test("a bare payment's receipt has no For or Paid by line, and centavos print as /100", async ({ page }) => {
  await resetMock();
  const soa = await addSoa({
    name: unique("AR Bare"),
    total: 50000,
    payments: [{ id: "p1", date: DAY, amount: 10500.5 }],
  });

  // Spaces only: nothing is saved.
  await page.goto(`/admin/soa/${soa.id}`);
  await page.getByLabel("For (optional)").fill("     ");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Save to send a receipt")).toHaveCount(0);
  expect((await storedPayments(soa.id))[0]).not.toHaveProperty("purpose");

  await sendReceipt(page, 0);
  const pdf = await lastReceipt();
  expect(pdf.text).toContain("PHP 10,500.50");
  expect(pdf.text).toContain("Ten Thousand Five Hundred Pesos and 50/100 Only");
  expect(pdf.text).not.toMatch(/^For$/m);
  expect(pdf.text).not.toContain("Paid by");

  await db().from("statements").delete().eq("id", soa.id);
});

test("each payment gets its own receipt, and a resend keeps the number but shows the edited For", async ({ page }) => {
  await resetMock();
  const soa = await addSoa({
    name: unique("AR Two Payments"),
    total: 100000,
    payments: [
      { id: "p1", date: DAY, amount: 10000, purpose: "Downpayment" },
      { id: "p2", date: "2026-11-20", amount: 40000, method: "bank_transfer", purpose: "Second payment" },
    ],
  });
  await page.goto(`/admin/soa/${soa.id}`);

  const first = await sendReceipt(page, 0);
  expect((await lastReceipt()).text).toContain("PHP 10,000.00");
  const second = await sendReceipt(page, 1);
  const secondPdf = await lastReceipt();
  expect(second).not.toBe(first);
  expect(secondPdf.text).toContain("PHP 40,000.00");
  expect(secondPdf.text).toContain("Forty Thousand Pesos Only");
  expect(secondPdf.text).toContain("Second payment");
  // Two payments in, still no running total or balance.
  expect(secondPdf.text).not.toContain("50,000");
  expect(secondPdf.text).not.toContain("60,000");

  // Edit the first payment's For, save, resend: same number, new text.
  await page.getByLabel("For (optional)").first().fill("Downpayment – Boracay 3D2N");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Save to send a receipt")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resend receipt" })).toHaveCount(2);
  const resent = await sendReceipt(page, 0);
  expect(resent).toBe(first);
  const resentPdf = await lastReceipt();
  expect(resentPdf.text).toContain("Downpayment – Boracay 3D2N");
  expect(resentPdf.text).toContain("PHP 10,000.00");

  await db().from("statements").delete().eq("id", soa.id);
});

test("the For field stops at 200 characters", async ({ page }) => {
  const soa = await addSoa({
    name: unique("AR Long For"),
    total: 1000,
    payments: [{ id: "p1", date: DAY, amount: 100 }],
  });
  await page.goto(`/admin/soa/${soa.id}`);
  const field = page.getByLabel("For (optional)");
  await field.fill("x".repeat(250));
  await expect(field).toHaveValue("x".repeat(200));

  await db().from("statements").delete().eq("id", soa.id);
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
    payments: [
      {
        id: "p1",
        date: DAY,
        amount: 1234567.89,
        method: "bank_transfer",
        reference: "BDO-REF-998877665544",
        purpose: longFor,
      },
    ],
  });
  await page.goto(`/admin/soa/${soa.id}`);
  await sendReceipt(page, 0);

  const pdf = await lastReceipt();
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

  await db().from("statements").delete().eq("id", soa.id);
});
