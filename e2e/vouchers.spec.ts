import { deflateSync, inflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

import { MOCK_URL } from "./env";
import { db, mockRequests, resetMock, unique } from "./helpers";

/**
 * Vouchers on uploaded designs (20261218120001_voucher_numbers_and_templates.sql):
 * every voucher is numbered <2-digit year>-100001; staff upload a PNG/JPG
 * design, mark where the voucher no. prints, generate a print run as one
 * PDF, and email single vouchers. Designs are in the fake S3
 * (e2e/mock-server.ts).
 */

test.beforeEach(async () => {
  await resetMock();
});

/** Last two digits of this year in Manila, as in voucher numbers. */
function yy(): string {
  const year = new Intl.DateTimeFormat("en", { timeZone: "Asia/Manila", year: "numeric" }).format(new Date());
  return year.slice(-2);
}

/** A plain RGB PNG of the given size. */
function png(width: number, height: number): Buffer {
  const row = Buffer.alloc(width * 3 + 1);
  for (let x = 0; x < width; x++) row.set([30, 120, 200], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Page count, first page size, embedded images and text runs of a react-pdf PDF. */
function readPdf(pdf: Buffer) {
  const raw = pdf.toString("latin1");
  const box = raw.match(/\/MediaBox\s*\[([^\]]+)\]/)?.[1].trim().split(/\s+/).map(Number) ?? [];
  const pages = raw.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
  const images = raw.match(/\/Subtype\s*\/Image/g)?.length ?? 0;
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
      lines.push(hex.map((h) => Buffer.from(h.slice(1, -1), "hex").toString("latin1")).join(""));
    }
  }
  return { pages, width: box[2], height: box[3], images, text: lines.join("\n") };
}

async function storedKeys(): Promise<string[]> {
  const objects = (await (await fetch(`${MOCK_URL}/__objects`)).json()) as { key: string }[];
  return objects.map((o) => o.key);
}

/** Uploads a design on the Designs tab and places the voucher no.; returns its row. */
async function addDesign(page: Page, name: string) {
  await page.goto("/admin/vouchers");
  await page.getByRole("tab", { name: "Designs" }).click();
  await page.getByRole("button", { name: "Add Design" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Voucher design image")
    .setInputFiles({ name: "design.png", mimeType: "image/png", buffer: png(1200, 600) });

  // 1200 px at 300 DPI is about 102 mm.
  await expect(dialog.getByLabel("Printed width (mm)")).toHaveValue("102");
  await expect(dialog.getByText("Prints at 102 × 51 mm, 299 DPI.")).toBeVisible();
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Printed width (mm)").fill("100");

  // Click three quarters across, a fifth down.
  const preview = dialog.getByTestId("template-preview");
  const box = (await preview.boundingBox())!;
  await preview.click({ position: { x: box.width * 0.75, y: box.height * 0.2 } });
  await expect(dialog.getByLabel("Across (%)")).toHaveValue(/^7[45](\.\d)?$/);
  await dialog.getByLabel("Across (%)").fill("75");
  await dialog.getByLabel("Down (%)").fill("20");
  await dialog.getByLabel("Size (pt)").fill("14");

  await dialog.getByRole("button", { name: "Add Design" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Design added.")).toBeVisible();

  const { data, error } = await db().from("voucher_templates").select("*").eq("name", name).single();
  if (error) throw error;
  return data;
}

test("a design is uploaded, a print run is generated on it, and one voucher is emailed", async ({ page }) => {
  const name = unique("Promo Design");
  const template = await addDesign(page, name);

  expect(template).toMatchObject({
    content_type: "image/png",
    image_width: 1200,
    image_height: 600,
    width_mm: 100,
    is_archived: false,
  });
  expect(template.fields).toEqual([
    { key: "voucher_no", x: 0.75, y: 0.2, fontSize: 14, color: "#000000", font: "Helvetica-Bold", align: "center" },
  ]);
  expect(template.storage_key).toMatch(/^voucher-templates\/[0-9a-f-]{36}\.png$/);
  expect(await storedKeys()).toContain(`e2e-private/${template.storage_key}`);

  // The design's image opens through the admin route (a private bucket link).
  const image = await page.request.get(`/admin/vouchers/templates/${template.id}/image`);
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toBe("image/png");

  // Generate a print run of 3.
  const title = unique("Free Breakfast");
  await page.getByRole("tab", { name: "Vouchers" }).click();
  await page.getByRole("button", { name: "Generate Vouchers" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("How many").fill("3");
  await dialog.getByRole("combobox", { name: "Design" }).click();
  await page.getByRole("option", { name }).click();
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Value").fill("Free breakfast for two");
  await dialog.getByRole("button", { name: "Generate" }).click();
  await expect(dialog.getByTestId("voucher-batch-result")).toContainText("Made 3 vouchers");

  const { data: made } = await db()
    .from("vouchers")
    .select("id, voucher_no, batch_id, template_id, status, type")
    .eq("title", title)
    .order("voucher_no");
  expect(made).toHaveLength(3);
  const numbers = made!.map((v) => v.voucher_no);
  for (const n of numbers) expect(n).toMatch(new RegExp(`^${yy()}-\\d{6}$`));
  const seq = numbers.map((n) => Number(n.split("-")[1]));
  expect(seq).toEqual([seq[0], seq[0] + 1, seq[0] + 2]);
  expect(new Set(made!.map((v) => v.batch_id)).size).toBe(1);
  expect(made!.every((v) => v.template_id === template.id && v.status === "available" && v.type === "physical")).toBe(true);
  await expect(dialog.getByTestId("voucher-batch-result")).toContainText(`${numbers[0]} to ${numbers[2]}`);

  // The print run PDF: one page per voucher at 100 mm wide, the design embedded once.
  const batch = await page.request.get(`/admin/vouchers/batches/${made![0].batch_id}/pdf?download=1`);
  expect(batch.status()).toBe(200);
  expect(batch.headers()["content-disposition"]).toBe(
    `attachment; filename="Vouchers-${numbers[0]}-to-${numbers[2]}.pdf"`
  );
  const batchPdf = readPdf(await batch.body());
  expect(batchPdf.pages).toBe(3);
  expect(batchPdf.images).toBe(1);
  // 100 x 50 mm in whole points.
  expect(batchPdf.width).toBe(283);
  expect(batchPdf.height).toBe(142);
  for (const n of numbers) expect(batchPdf.text).toContain(n);

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  // The table lists them by number; email the first one.
  await page.getByPlaceholder(/Search by voucher no\./).fill(numbers[0]);
  const row = page.getByRole("row", { name: new RegExp(numbers[0]) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `Email voucher ${numbers[0]}` }).click();
  const send = page.getByRole("dialog");
  await send.getByLabel("To").fill("guest@example.com");
  await send.getByRole("button", { name: "Send voucher" }).click();
  await expect(send).toBeHidden();
  await expect(page.getByText(`Voucher ${numbers[0]} sent to guest@example.com.`)).toBeVisible();

  const sent = (await mockRequests()).filter((r) => r.path === "/resend/emails");
  expect(sent).toHaveLength(1);
  const body = sent[0].body as {
    to: string | string[];
    subject: string;
    attachments: Array<{ filename: string; content: string | { type: "Buffer"; data: number[] } }>;
  };
  expect(body.subject).toBe(`Your TravelSentro voucher ${numbers[0]}`);
  expect(body.attachments[0].filename).toBe(`Voucher-${numbers[0]}.pdf`);
  const content = body.attachments[0].content;
  const emailed = readPdf(typeof content === "string" ? Buffer.from(content, "base64") : Buffer.from(content.data));
  expect(emailed.pages).toBe(1);
  expect(emailed.text).toContain(numbers[0]);
  expect(emailed.text).not.toContain(numbers[1]);

  const { data: log } = await db().from("voucher_emails").select("sent_to, status, subject").eq("voucher_id", made![0].id);
  expect(log).toEqual([{ sent_to: "guest@example.com", status: "sent", subject: `Your TravelSentro voucher ${numbers[0]}` }]);

  // A single voucher's own PDF.
  const single = await page.request.get(`/admin/vouchers/${made![1].id}/pdf`);
  expect(single.status()).toBe(200);
  expect(single.headers()["content-disposition"]).toBe(`inline; filename="Voucher-${numbers[1]}.pdf"`);
  expect(readPdf(await single.body()).text).toContain(numbers[1]);

  // An archived design can't be picked for new print runs.
  await db().from("voucher_templates").update({ is_archived: true }).eq("id", template.id);
  await page.reload();
  await page.getByRole("button", { name: "Generate Vouchers" }).click();
  const generate = page.getByRole("dialog");
  await expect(generate.getByRole("button", { name: "Generate" }).or(generate.getByText(/Add a voucher design first/))).toBeVisible();
  // Other tests' designs may still be active; if so the picker shows, without this one.
  const picker = generate.getByRole("combobox", { name: "Design" });
  if (await picker.count()) await picker.click();
  await expect(page.getByRole("option", { name })).toHaveCount(0);
});

test("a voucher made by hand gets the next number, and keeps it when edited", async ({ page }) => {
  const title = unique("Hand Voucher");
  await page.goto("/admin/vouchers");
  await page.getByRole("button", { name: "Add Voucher" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Value").fill("₱500 off");
  await dialog.getByRole("combobox", { name: "Design" }).click();
  await page.getByRole("option", { name: "No design (can't be printed or emailed)" }).click();
  await dialog.getByRole("button", { name: "Add Voucher" }).click();
  await expect(dialog).toBeHidden();

  const { data: voucher } = await db().from("vouchers").select("id, voucher_no").eq("title", title).single();
  expect(voucher!.voucher_no).toMatch(new RegExp(`^${yy()}-\\d{6}$`));

  // The number can't be changed, even directly in the database.
  await db().from("vouchers").update({ voucher_no: "99-999999", value_label: "₱600 off" }).eq("id", voucher!.id);
  const { data: after } = await db().from("vouchers").select("voucher_no, value_label").eq("id", voucher!.id).single();
  expect(after).toEqual({ voucher_no: voucher!.voucher_no, value_label: "₱600 off" });

  // No design: no PDF.
  await page.reload();
  await page.getByPlaceholder(/Search by voucher no\./).fill(voucher!.voucher_no);
  await expect(page.getByRole("row", { name: new RegExp(voucher!.voucher_no) }).getByText("No design")).toBeVisible();
  expect((await page.request.get(`/admin/vouchers/${voucher!.id}/pdf`)).status()).toBe(404);
});

test("a design that isn't really an image is refused and its upload removed", async ({ page }) => {
  const name = unique("Fake Design");
  await page.goto("/admin/vouchers");
  await page.getByRole("tab", { name: "Designs" }).click();
  await page.getByRole("button", { name: "Add Design" }).click();
  const dialog = page.getByRole("dialog");

  // Looks like a PNG to the browser (right type, opens as an image)...
  await dialog
    .getByLabel("Voucher design image")
    .setInputFiles({ name: "design.png", mimeType: "image/png", buffer: png(800, 400) });
  await dialog.getByLabel("Name").fill(name);
  const keysBefore = await storedKeys();

  // ...but what reaches storage is something else.
  await page.route(/\/s3\/e2e-private\/voucher-templates\//, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await route.continue({ postData: Buffer.from("not an image at all") });
  });
  await dialog.getByRole("button", { name: "Add Design" }).click();
  await expect(page.getByText("Please upload a PNG or JPG image up to 15 MB.")).toBeVisible();

  const { data } = await db().from("voucher_templates").select("id").eq("name", name);
  expect(data).toEqual([]);
  // The bad upload was deleted again.
  expect((await storedKeys()).sort()).toEqual(keysBefore.sort());
});
