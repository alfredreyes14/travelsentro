import { deflateSync, inflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

import { MOCK_URL } from "./env";
import { db, mockRequests, resetMock, unique } from "./helpers";

/**
 * Vouchers on uploaded designs (20261218120001_voucher_numbers_and_templates.sql):
 * every voucher is numbered <2-digit year>-100001; staff upload a PNG/JPG
 * design (front and back), mark where the voucher no. prints, generate a print run as one
 * PDF, email single vouchers, and archive or delete them
 * (20261227152542_voucher_backs_archive_delete.sql). Designs are in the fake S3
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
function png(width: number, height: number, rgb = [30, 120, 200]): Buffer {
  const row = Buffer.alloc(width * 3 + 1);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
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
  let content = "";
  const streams = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streams.exec(raw))) {
    const start = m.index + m[0].length;
    let stream: string;
    try {
      stream = inflateSync(pdf.subarray(start, raw.indexOf("endstream", start))).toString("latin1");
    } catch {
      continue;
    }
    content += stream;
    for (const block of stream.match(/BT[\s\S]*?ET/g) ?? []) {
      const hex = block.match(/<([0-9a-fA-F]*)>/g) ?? [];
      lines.push(hex.map((h) => Buffer.from(h.slice(1, -1), "hex").toString("latin1")).join(""));
    }
  }
  return { pages, width: box[2], height: box[3], images, text: lines.join("\n"), content };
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
    .getByLabel("Voucher front image")
    .setInputFiles({ name: "design.png", mimeType: "image/png", buffer: png(1200, 600) });

  // 1200 px at 300 DPI is about 102 mm.
  await expect(dialog.getByLabel("Printed width (mm)")).toHaveValue("102");
  await expect(dialog.getByText("Prints at 102 × 51 mm, 299 DPI.")).toBeVisible();
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Printed width (mm)").fill("100");

  // Both sides are needed, in the same shape.
  const save = dialog.getByRole("button", { name: "Add Design" });
  await expect(save).toBeDisabled();
  const backInput = dialog.getByLabel("Voucher back image");
  await backInput.setInputFiles({ name: "back.png", mimeType: "image/png", buffer: png(600, 600) });
  await expect(dialog.getByText(/The back must be the same shape as the front/)).toBeVisible();
  await expect(save).toBeDisabled();
  await backInput.setInputFiles({ name: "back.png", mimeType: "image/png", buffer: png(1200, 600, [200, 60, 30]) });
  await expect(dialog.getByText(/The back must be the same shape as the front/)).toBeHidden();

  // Click the back three quarters across, a fifth down.
  const preview = dialog.getByTestId("template-preview-back");
  const box = (await preview.boundingBox())!;
  await preview.click({ position: { x: box.width * 0.75, y: box.height * 0.2 } });
  await expect(dialog.getByLabel("Across (%)")).toHaveValue(/^7[45](\.\d)?$/);
  await dialog.getByLabel("Across (%)").fill("75");
  await dialog.getByLabel("Down (%)").fill("20");
  await dialog.getByLabel("Size (pt)").fill("14");
  await expect(dialog.getByRole("combobox", { name: "Prints on" })).toContainText("Back");
  await dialog.getByRole("combobox", { name: "Direction" }).click();
  await page.getByRole("option", { name: "Vertical, reads upwards" }).click();
  await expect(preview.getByText("26-100001")).toBeVisible();
  await expect(dialog.getByTestId("template-preview-front").getByText("26-100001")).toHaveCount(0);

  await save.click();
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
    back_content_type: "image/png",
    back_image_width: 1200,
    back_image_height: 600,
    width_mm: 100,
    is_archived: false,
  });
  expect(template.fields).toEqual([
    {
      key: "voucher_no", x: 0.75, y: 0.2, fontSize: 14, color: "#000000", font: "Helvetica-Bold", align: "center",
      side: "back", direction: "up",
    },
  ]);
  expect(template.storage_key).toMatch(/^voucher-templates\/[0-9a-f-]{36}\.png$/);
  expect(template.back_storage_key).toMatch(/^voucher-templates\/[0-9a-f-]{36}\.png$/);
  expect(await storedKeys()).toEqual(
    expect.arrayContaining([`e2e-private/${template.storage_key}`, `e2e-private/${template.back_storage_key}`])
  );

  // The design's image opens through the admin route (a private bucket link).
  const image = await page.request.get(`/admin/vouchers/templates/${template.id}/image`);
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toBe("image/png");
  const backImage = await page.request.get(`/admin/vouchers/templates/${template.id}/image?side=back`);
  expect(backImage.status()).toBe(200);
  expect(await backImage.body()).not.toEqual(await image.body());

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

  // The print run PDF: a front and a back page per voucher at 100 mm wide, each side embedded once.
  const batch = await page.request.get(`/admin/vouchers/batches/${made![0].batch_id}/pdf?download=1`);
  expect(batch.status()).toBe(200);
  expect(batch.headers()["content-disposition"]).toBe(
    `attachment; filename="Vouchers-${numbers[0]}-to-${numbers[2]}.pdf"`
  );
  const batchPdf = readPdf(await batch.body());
  expect(batchPdf.pages).toBe(6);
  expect(batchPdf.images).toBe(2);
  // 100 x 50 mm in whole points.
  expect(batchPdf.width).toBe(283);
  expect(batchPdf.height).toBe(142);
  for (const n of numbers) expect(batchPdf.text.split(n)).toHaveLength(2);
  // Turned a quarter: the number reads up the voucher.
  expect(batchPdf.content).toMatch(/(^|\n)0 -1 1 0 \S+ \S+ cm/);

  // On photo paper: front and back together, as many vouchers per sheet as fit.
  const fit = dialog.getByTestId("print-run-fit");
  await expect(dialog.getByRole("combobox", { name: "Paper size" })).toContainText("4R (4 × 6 in)");
  await expect(fit).toContainText("1 voucher per sheet, front and back together on the same side (3 sheets)");
  await expect(fit).toContainText("borderless");
  await dialog.getByRole("combobox", { name: "Paper size" }).click();
  await page.getByRole("option", { name: "A4 (210 × 297 mm)" }).click();
  await expect(fit).toContainText("5 vouchers per sheet, front and back together on the same side (1 sheet)");
  await expect(fit).not.toContainText("borderless");
  const sheetHref = await dialog.getByText("Open PDF").getAttribute("href");
  expect(sheetHref).toBe(`/admin/vouchers/batches/${made![0].batch_id}/pdf?paper=a4`);
  const sheet = await page.request.get(sheetHref!);
  expect(sheet.status()).toBe(200);
  const sheetPdf = readPdf(await sheet.body());
  expect(sheetPdf).toMatchObject({ pages: 1, images: 2, width: 595, height: 842 });
  for (const n of numbers) expect(sheetPdf.text.split(n)).toHaveLength(2);
  expect((await page.request.get(`/admin/vouchers/batches/${made![0].batch_id}/pdf?paper=a9`)).status()).toBe(400);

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
  expect(emailed.pages).toBe(2);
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
    .getByLabel("Voucher front image")
    .setInputFiles({ name: "design.png", mimeType: "image/png", buffer: png(800, 400) });
  await dialog
    .getByLabel("Voucher back image")
    .setInputFiles({ name: "back.png", mimeType: "image/png", buffer: png(800, 400) });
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
  // The bad uploads were deleted again.
  expect((await storedKeys()).sort()).toEqual(keysBefore.sort());
});

test("a design saved before backs were required gets its back added, and keeps its placement", async ({ page }) => {
  // As such a design was saved: no back, no side or direction on the field.
  const made = await addDesign(page, unique("Two Sided"));
  const name = unique("Old Design");
  const key = `voucher-templates/${crypto.randomUUID()}.png`;
  const { data: old, error } = await db()
    .from("voucher_templates")
    .insert({
      name,
      storage_key: key,
      content_type: "image/png",
      image_width: 1200,
      image_height: 600,
      width_mm: 100,
      fields: [
        { key: "voucher_no", x: 0.3, y: 0.6, fontSize: 14, color: "#000000", font: "Helvetica-Bold", align: "center" },
      ],
    })
    .select("id")
    .single();
  if (error) throw error;

  await page.reload();
  await page.getByRole("tab", { name: "Designs" }).click();
  const card = page.getByTestId("voucher-template-card").filter({ hasText: name });
  await expect(card.getByText("No back yet")).toBeVisible();
  await card.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  await dialog
    .getByLabel("Voucher back image")
    .setInputFiles({ name: "back.png", mimeType: "image/png", buffer: png(1200, 600) });
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText("No back yet")).toHaveCount(0);

  const { data: after } = await db().from("voucher_templates").select("*").eq("id", old!.id).single();
  expect(after.back_storage_key).toMatch(/^voucher-templates\//);
  expect(after.fields[0]).toMatchObject({ x: 0.3, y: 0.6, side: "front", direction: "horizontal" });

  // Once there, a back can't be swapped, even directly in the database.
  await db().from("voucher_templates").update({ back_storage_key: "voucher-templates/x.png" }).eq("id", made.id);
  const { data: kept } = await db().from("voucher_templates").select("back_storage_key").eq("id", made.id).single();
  expect(kept!.back_storage_key).toBe(made.back_storage_key);
});

async function addVoucher(values: Record<string, unknown> = {}) {
  const { data, error } = await db()
    .from("vouchers")
    .insert({ type: "digital", title: unique("Voucher"), value_label: "₱500 off", ...values })
    .select("id, voucher_no")
    .single();
  if (error) throw error;
  return data;
}

test("a physical voucher starts unassigned, and can be assigned and unassigned again", async ({ page }) => {
  const contactName = unique("Voucher Guest");
  const email = `${unique("voucher-guest").replace(/\s+/g, "-")}@example.com`;
  const { data: contact, error } = await db()
    .from("contacts")
    .insert({ name: contactName, email })
    .select("id")
    .single();
  if (error) throw error;
  const title = unique("Physical Voucher");
  const contactId = async () =>
    (await db().from("vouchers").select("contact_id, type").eq("title", title).single()).data;

  await page.goto("/admin/vouchers");
  await page.getByRole("button", { name: "Add Voucher" }).click();
  const dialog = page.getByRole("dialog");
  const assignee = dialog.getByRole("combobox", { name: "Assigned to" });
  await expect(assignee).toHaveValue("Unassigned");
  await dialog.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "Physical" }).click();
  await expect(assignee).toHaveValue("Unassigned");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Value").fill("₱500 off");
  await dialog.getByRole("button", { name: "Add Voucher" }).click();
  await expect(dialog).toBeHidden();
  expect(await contactId()).toEqual({ contact_id: null, type: "physical" });

  // Typing a name replaces "Unassigned".
  const row = page.getByRole("row", { name: new RegExp(title) });
  await row.getByText(title).click();
  await assignee.click();
  await page.keyboard.type(contactName);
  await page.getByRole("option", { name: contactName }).click();
  await expect(assignee).toHaveValue(`${contactName} (${email})`);
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText(contactName);
  expect((await contactId())!.contact_id).toBe(contact!.id);

  await row.getByText(title).click();
  await expect(assignee).toHaveValue(`${contactName} (${email})`);
  // Emptying the box and typing finds contacts too.
  await assignee.click();
  await page.keyboard.press("Backspace");
  await page.keyboard.type(contactName);
  await expect(page.getByRole("option", { name: contactName })).toBeVisible();
  // Leaving it empty without picking keeps who it was assigned to.
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await dialog.getByLabel("Title").click();
  await expect(assignee).toHaveValue(`${contactName} (${email})`);
  await assignee.click();
  await page.getByRole("option", { name: "Unassigned" }).click();
  await expect(assignee).toHaveValue("Unassigned");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("Unassigned");
  expect((await contactId())!.contact_id).toBeNull();
});

const voucherExists = async (id: string) =>
  ((await db().from("vouchers").select("id").eq("id", id)).data ?? []).length === 1;

test("a voucher is archived, restored and permanently deleted", async ({ page }) => {
  const voucher = await addVoucher();
  const no = voucher.voucher_no;
  await page.goto("/admin/vouchers");
  await page.getByPlaceholder(/Search by voucher no\./).fill(no);
  const row = page.getByRole("row", { name: new RegExp(no) });
  const view = page.getByRole("combobox", { name: "Active or archived" });

  await row.getByRole("button", { name: `Archive voucher ${no}` }).click();
  await expect(page.getByText(`Voucher ${no} archived.`)).toBeVisible();
  await expect(row).toHaveCount(0);

  await view.click();
  await page.getByRole("option", { name: "Archived" }).click();
  await row.getByRole("button", { name: `Restore voucher ${no}` }).click();
  await expect(page.getByText(`Voucher ${no} restored.`)).toBeVisible();
  await expect(row).toHaveCount(0);
  await view.click();
  await page.getByRole("option", { name: "Active" }).click();

  // Not issued: a plain confirmation, and Cancel keeps it.
  await row.getByRole("button", { name: `Delete voucher ${no}` }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: `Delete voucher ${no}?` })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Delete" })).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await voucherExists(voucher.id)).toBe(true);

  await row.getByRole("button", { name: `Delete voucher ${no}` }).click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(`Voucher ${no} deleted.`)).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(await voucherExists(voucher.id)).toBe(false);
});

test("deleting an issued voucher, archived or not, warns first and says why", async ({ page }) => {
  const redeemed = await addVoucher({ status: "redeemed", redeemed_at: new Date().toISOString() });
  const emailed = await addVoucher({ archived_at: new Date().toISOString() });
  const { error } = await db()
    .from("voucher_emails")
    .insert({ voucher_id: emailed.id, sent_to: "guest@example.com", subject: "Voucher", status: "sent" });
  if (error) throw error;

  await page.goto("/admin/vouchers");
  const dialog = page.getByRole("alertdialog");

  await page.getByRole("button", { name: `Delete voucher ${redeemed.voucher_no}` }).click();
  await expect(dialog.getByRole("heading", { name: `Voucher ${redeemed.voucher_no} has been issued` })).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("It has been redeemed.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await voucherExists(redeemed.id)).toBe(true);

  await page.getByRole("combobox", { name: "Active or archived" }).click();
  await page.getByRole("option", { name: "Archived" }).click();
  await page.getByRole("button", { name: `Delete voucher ${emailed.voucher_no}` }).click();
  await expect(dialog.getByRole("alert")).toContainText("It was emailed to a customer.");
  await dialog.getByRole("button", { name: "Delete issued voucher" }).click();
  await expect(page.getByText(`Voucher ${emailed.voucher_no} deleted.`)).toBeVisible();
  expect(await voucherExists(emailed.id)).toBe(false);
});
