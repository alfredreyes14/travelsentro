import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { MOCK_URL } from "./env";
import { db, pickCustomer, pickService, seedLead, unique } from "./helpers";

/**
 * The SOA maker form: what it refuses to save, and that fixing a field
 * always lets it save. Covers the bug where a cleared number field kept
 * showing its saved number while the form held nothing, so saving said
 * "Please fix the highlighted fields" with no field to fix.
 */

/** Closes the exclusions of every new SOA. */
const DEFAULT_EXCLUSION = "Anything not mentioned in the above inclusions.";
const FIX_BEFORE_SAVING = "Please fix the highlighted fields before saving.";

/** YYYY-MM-DD in Manila, `offset` days from today. */
function manilaDay(offset = 0): string {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

/** A customer in the CRM, for a new SOA. */
async function addCustomer() {
  return seedLead({ name: unique("SOA Customer"), inquiry: false });
}

/** A saved SOA for a new customer: Adult 2 x 1,000 = 2,000. */
async function addSoa(name: string) {
  const customer = await addCustomer();
  const { data, error } = await db()
    .from("statements")
    .insert({
      kind: "generated",
      bill_to_name: name,
      contact_id: customer.id,
      issue_date: manilaDay(),
      service_type: "tour_package",
      line_items: [
        { section: "inclusion", description: "Adult", priced: true, quantity: 2, unitPrice: 1000 },
      ],
      subtotal_amount: 2000,
      total_amount: 2000,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function statement(billTo: string) {
  const { data, error } = await db()
    .from("statements")
    .select("id, line_items, installments, fees, pax, subtotal_amount, fee_amount, total_amount, due_date")
    .eq("bill_to_name", billTo)
    .single();
  if (error) throw error;
  return data;
}

/** Removes the SOA and its customer. */
async function removeStatement(billTo: string) {
  const { data } = await db().from("statements").select("contact_id").eq("bill_to_name", billTo);
  await db().from("statements").delete().eq("bill_to_name", billTo);
  const contactIds = (data ?? []).map((row) => row.contact_id).filter((id): id is string => !!id);
  if (contactIds.length > 0) await db().from("contacts").delete().in("id", contactIds);
}

/** Opens a page once it's interactive, so nothing typed is lost to hydration. */
async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: "networkidle" });
}

/**
 * Clicks a form button. The error toast sits over the action bar for a few
 * seconds, so the click is sent to the button itself.
 */
async function press(page: Page, button: string) {
  await page.getByRole("button", { name: button }).dispatchEvent("click");
}

/** Clicks save and waits for the "fix the fields" toast. */
async function saveExpectingErrors(page: Page, button: string) {
  await press(page, button);
  await expect(page.getByText(FIX_BEFORE_SAVING).last()).toBeVisible();
}

async function createAndWait(page: Page) {
  await press(page, "Create Statement");
  await page.waitForURL(/\/admin\/soa\/[0-9a-f-]{36}$/);
}

test("required fields are flagged, and once filled in the statement is created", async ({ page }) => {
  const billTo = unique("SOA maker E2E");
  const customer = await addCustomer();
  await open(page, "/admin/soa/new");

  await saveExpectingErrors(page, "Create Statement");
  await expect(page.getByText("Pick the customer this SOA is for")).toBeVisible();
  await expect(page.getByText("Please enter who this is billed to")).toBeVisible();
  await expect(page.getByText("Pick a service", { exact: true })).toBeVisible();
  await expect(page.getByText("Please type this line")).toBeVisible();
  await expect(page.getByText("Please enter an amount")).toBeVisible();

  await pickCustomer(page, customer.name);
  await pickService(page);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.locator('input[name="lineItems.0.description"]').fill("Adult");
  await page.locator('input[name="lineItems.0.unitPrice"]').fill("1500");
  await createAndWait(page);

  const soa = await statement(billTo);
  expect(soa.total_amount).toBe(1500);
  await removeStatement(billTo);
});

test("an Other service must be typed in, and is dropped when the service changes", async ({ page }) => {
  const billTo = unique("SOA other service E2E");
  const id = await addSoa(billTo);
  const saved = async () => {
    const { data } = await db().from("statements").select("service_type, service_other").eq("id", id).single();
    return data;
  };
  await open(page, `/admin/soa/${id}`);

  const other = page.getByLabel("What is the service?");
  await expect(other).toHaveCount(0);
  await page.getByRole("combobox", { name: "Service" }).click();
  await expect(page.getByRole("option", { name: "Not set" })).toHaveCount(0);
  await page.getByRole("option", { name: "Other", exact: true }).click();
  await saveExpectingErrors(page, "Save Changes");
  await expect(page.getByText("Type what the service is")).toBeVisible();

  await other.fill("dummy ticket");
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();
  expect(await saved()).toEqual({ service_type: "other", service_other: "dummy ticket" });

  await page.reload({ waitUntil: "networkidle" });
  await expect(other).toHaveValue("dummy ticket");
  await pickService(page, "Visa Services");
  await expect(other).toHaveCount(0);
  await press(page, "Save Changes");
  await expect.poll(saved).toEqual({ service_type: "visa_services", service_other: null });
  await removeStatement(billTo);
});

test("a cleared Qty or Unit price shows blank, and retyping the same number saves", async ({ page }) => {
  const billTo = unique("SOA cleared E2E");
  const id = await addSoa(billTo);
  await open(page, `/admin/soa/${id}`);

  const qty = page.locator('input[name="lineItems.0.quantity"]');
  const price = page.locator('input[name="lineItems.0.unitPrice"]');
  await expect(qty).toHaveValue("2");

  // Backspace, as a person would: the old "2" must not come back.
  await qty.click();
  await qty.press("End");
  await qty.press("Backspace");
  await expect(qty).toHaveValue("");
  await price.fill("");
  await expect(price).toHaveValue("");

  await saveExpectingErrors(page, "Save Changes");
  await expect(page.getByText("Please enter a quantity")).toBeVisible();
  await expect(page.getByText("Please enter an amount")).toBeVisible();

  // The same numbers as before.
  await qty.fill("2");
  await price.fill("1000");
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();
  await expect(page.getByText(FIX_BEFORE_SAVING)).toHaveCount(0);

  expect((await statement(billTo)).total_amount).toBe(2000);
  await removeStatement(billTo);
});

test("preview refuses a broken form, then opens once it's fixed", async ({ page }) => {
  const billTo = unique("SOA preview E2E");
  const id = await addSoa(billTo);
  await open(page, `/admin/soa/${id}`);

  const price = page.locator('input[name="lineItems.0.unitPrice"]');
  await price.fill("");
  await press(page, "Preview");
  await expect(page.getByText("Please fix the highlighted fields before previewing.")).toBeVisible();

  await price.fill("1200");
  const preview = page.waitForResponse((r) => r.url().endsWith("/admin/soa/preview"));
  const popup = page.waitForEvent("popup");
  await press(page, "Preview");
  const response = await preview;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  await (await popup).close();

  // Preview doesn't save.
  expect((await statement(billTo)).total_amount).toBe(2000);
  await removeStatement(billTo);
});

test("a line with errors can be removed, or switched to no price", async ({ page }) => {
  const billTo = unique("SOA lines E2E");
  const customer = await addCustomer();
  await open(page, "/admin/soa/new");
  await pickCustomer(page, customer.name);
  await pickService(page);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.locator('input[name="lineItems.0.description"]').fill("Adult");
  await page.locator('input[name="lineItems.0.unitPrice"]').fill("1000");

  // Row 1 is the default exclusion, so new inclusions are rows 2 and 3.
  // Inclusion 2: blank. Inclusion 3: described but priced with no price.
  await page.getByRole("button", { name: "Add inclusion" }).click();
  await page.getByRole("button", { name: "Add inclusion" }).click();
  await page.locator('input[name="lineItems.3.description"]').fill("Daily breakfast");
  await saveExpectingErrors(page, "Create Statement");
  await expect(page.getByText("Please type this line")).toBeVisible();

  await page.getByRole("switch", { name: "Has a price: Inclusion 3" }).click();
  await page.getByRole("button", { name: "Remove Inclusion 2" }).click();
  await expect(page.locator('input[name="lineItems.3.description"]')).toHaveCount(0);
  await createAndWait(page);

  const soa = await statement(billTo);
  expect(soa.line_items).toEqual([
    expect.objectContaining({ description: "Adult", priced: true, quantity: 1, unitPrice: 1000 }),
    expect.objectContaining({ section: "exclusion", description: DEFAULT_EXCLUSION, priced: false }),
    expect.objectContaining({ description: "Daily breakfast", priced: false }),
  ]);
  expect(soa.total_amount).toBe(1000);
  await removeStatement(billTo);
});

test("removing a saved exclusion doesn't add an inclusion", async ({ page }) => {
  // Only lines the form opened with went wrong: each section kept its own
  // copy of the shared list, so the Inclusions section still held the
  // removed exclusion and brought it back as an inclusion.
  const billTo = unique("SOA exclusion remove E2E");
  const id = await addSoa(billTo);
  const { error } = await db()
    .from("statements")
    .update({
      line_items: [
        { section: "inclusion", description: "Adult", priced: true, quantity: 2, unitPrice: 1000 },
        { section: "exclusion", description: "Travel tax", priced: false },
      ],
    })
    .eq("id", id);
  if (error) throw error;
  await open(page, `/admin/soa/${id}`);

  await page.getByRole("button", { name: "Remove Exclusion 1" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();

  await expect(page.getByText("No exclusions yet.")).toBeVisible();
  await expect(page.locator('input[name="lineItems.1.description"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Inclusion 2" })).toHaveCount(0);
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();

  expect((await statement(billTo)).line_items).toEqual([
    expect.objectContaining({ section: "inclusion", description: "Adult", quantity: 2, unitPrice: 1000 }),
  ]);
  await removeStatement(billTo);
});

test("a new SOA starts with the default exclusion, which can be removed for good", async ({ page }) => {
  const billTo = unique("SOA default exclusion E2E");
  const customer = await addCustomer();
  await open(page, "/admin/soa/new");
  await expect(page.locator('input[name="lineItems.1.description"]')).toHaveValue(DEFAULT_EXCLUSION);
  await pickCustomer(page, customer.name);
  await pickService(page);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.locator('input[name="lineItems.0.description"]').fill("Adult");
  await page.locator('input[name="lineItems.0.unitPrice"]').fill("1000");

  // A new exclusion goes above it.
  await page.getByRole("button", { name: "Add exclusion" }).click();
  await page.locator('input[name="lineItems.1.description"]').fill("Travel tax");
  await expect(page.locator('input[name="lineItems.2.description"]')).toHaveValue(DEFAULT_EXCLUSION);
  await createAndWait(page);
  const saved = await statement(billTo);
  expect((saved.line_items as Array<{ description: string }>).map((l) => l.description)).toEqual([
    "Adult",
    "Travel tax",
    DEFAULT_EXCLUSION,
  ]);

  await open(page, `/admin/soa/${saved.id}`);
  await page.getByRole("button", { name: "Remove Exclusion 2" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator('input[name="lineItems.1.description"]')).toHaveValue("Travel tax");
  await expect(page.locator('input[name="lineItems.2.description"]')).toHaveCount(0);
  await removeStatement(billTo);
});

test("installments must cover the total", async ({ page }) => {
  const billTo = unique("SOA installments E2E");
  const customer = await addCustomer();
  await open(page, "/admin/soa/new");
  await pickCustomer(page, customer.name);
  await pickService(page);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.locator('input[name="lineItems.0.description"]').fill("Adult");
  await page.locator('input[name="lineItems.0.unitPrice"]').fill("1000");

  await page.getByRole("button", { name: "Add installment" }).click();
  const amount = page.locator('input[name="installments.0.amount"]');
  // A new installment starts at what isn't scheduled yet.
  await expect(amount).toHaveValue("1000");
  await amount.fill("600");
  await saveExpectingErrors(page, "Create Statement");
  await expect(page.getByText("The payment schedule must cover the balance.")).toBeVisible();

  await page.getByRole("button", { name: "Add installment" }).click();
  await expect(page.locator('input[name="installments.1.amount"]')).toHaveValue("400");
  await createAndWait(page);

  const soa = await statement(billTo);
  expect((soa.installments as Array<{ amount: number }>).map((i) => i.amount)).toEqual([600, 400]);
  await removeStatement(billTo);
});

test("with an AR already paid, a schedule only has to cover the balance", async ({ page }) => {
  const billTo = unique("SOA balance schedule E2E");
  const customer = await addCustomer();
  await open(page, "/admin/soa/new");
  await pickCustomer(page, customer.name);
  await pickService(page);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.locator('input[name="lineItems.0.description"]').fill("Adult");
  await page.locator('input[name="lineItems.0.unitPrice"]').fill("1000");
  await createAndWait(page);

  const soa = await statement(billTo);
  const { error } = await db()
    .from("receipts")
    .insert({ statement_id: soa.id, receipt_date: "2026-11-01", amount: 400 });
  if (error) throw error;

  try {
    await open(page, `/admin/soa/${soa.id}`);
    await page.getByRole("button", { name: "Add installment" }).click();
    // A new installment starts at the remaining balance, not the total.
    const amount = page.locator('input[name="installments.0.amount"]');
    await expect(amount).toHaveValue("600");
    await page.locator('input[name="installments.0.dueDate"]').fill("2027-03-01");
    // The AR covers what was paid before the schedule, not this installment.
    await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();
    await press(page, "Save Changes");
    await expect(page.getByText("Statement saved.")).toBeVisible();

    const { data: saved } = await db()
      .from("statements")
      .select("installments, next_due_date")
      .eq("id", soa.id)
      .single();
    expect((saved?.installments as Array<{ amount: number }>).map((i) => i.amount)).toEqual([600]);
    expect(saved?.next_due_date).toBe("2027-03-01");
  } finally {
    await db().from("receipts").delete().eq("statement_id", soa.id);
    await removeStatement(billTo);
  }
});

test("a per-pax fee needs the pax, and is charged per pax", async ({ page }) => {
  const billTo = unique("SOA fee E2E");
  const feeName = unique("Terminal fee");
  const { data: fee, error } = await db()
    .from("fees")
    .insert({ name: feeName, fee_type: "per_pax", value: 150 })
    .select("id")
    .single();
  if (error) throw error;

  try {
    const customer = await addCustomer();
    await open(page, "/admin/soa/new");
    await pickCustomer(page, customer.name);
    await pickService(page);
    await page.getByLabel("Bill to", { exact: true }).fill(billTo);
    await page.locator('input[name="lineItems.0.description"]').fill("Adult");
    await page.locator('input[name="lineItems.0.unitPrice"]').fill("1000");
    await page.getByRole("checkbox", { name: `Add ${feeName}` }).click();

    await saveExpectingErrors(page, "Create Statement");
    await expect(page.getByText("A per-pax fee is ticked. Enter the number of pax.")).toBeVisible();

    await page.getByLabel("Pax (optional)").fill("2");
    await createAndWait(page);

    const soa = await statement(billTo);
    // The stored subtotal includes fees (lib/soa/soa-row.ts).
    expect(soa).toMatchObject({ pax: 2, subtotal_amount: 1300, fee_amount: 300, total_amount: 1300 });
  } finally {
    await removeStatement(billTo);
    await db().from("fees").delete().eq("id", fee.id);
  }
});

test("a due date before the statement date is flagged until it's fixed", async ({ page }) => {
  const billTo = unique("SOA due E2E");
  const id = await addSoa(billTo);
  await open(page, `/admin/soa/${id}`);

  await page.getByLabel("Due date (optional)").fill(manilaDay(-1));
  await saveExpectingErrors(page, "Save Changes");
  await expect(page.getByText("Due date can't be before the statement date")).toBeVisible();

  await page.getByLabel("Due date (optional)").fill(manilaDay(7));
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();
  expect((await statement(billTo)).due_date).toBe(manilaDay(7));
  await removeStatement(billTo);
});

test("a previous SOA's cleared total shows blank, and retyping it saves", async ({ page }) => {
  const billTo = unique("Previous SOA E2E");
  const { data, error } = await db()
    .from("statements")
    .insert({
      kind: "previous",
      bill_to_name: billTo,
      contact_id: (await addCustomer()).id,
      issue_date: manilaDay(),
      service_type: "tour_package",
      original_no: "OLD-0001",
      subtotal_amount: 5000,
      total_amount: 5000,
    })
    .select("id")
    .single();
  if (error) throw error;
  await open(page, `/admin/soa/${data.id}`);

  const total = page.getByLabel("Total amount");
  await expect(total).toHaveValue("5000");
  await total.fill("");
  await expect(total).toHaveValue("");
  await saveExpectingErrors(page, "Save Changes");

  await total.fill("5000");
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();
  expect((await statement(billTo)).total_amount).toBe(5000);
  await removeStatement(billTo);
});

/** A previous SOA with an attached original in the fake storage. */
async function addPreviousSoaWithFile(
  billTo: string,
  file: { name: string; type: string; ext: string },
  extra: Record<string, unknown> = {}
) {
  const key = `statements/${randomUUID()}.${file.ext}`;
  const body = "attached original";
  await fetch(`${MOCK_URL}/s3/e2e-private/${key}`, {
    method: "PUT",
    body,
    headers: { "content-type": file.type },
  });
  const { data, error } = await db()
    .from("statements")
    .insert({
      kind: "previous",
      bill_to_name: billTo,
      contact_id: (await addCustomer()).id,
      issue_date: manilaDay(),
      service_type: "tour_package",
      subtotal_amount: 5000,
      total_amount: 5000,
      file_storage_key: key,
      file_name: file.name,
      file_content_type: file.type,
      file_size_bytes: body.length,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id as string, body };
}

const ATTACHED_PDF = { name: "old-soa.pdf", type: "application/pdf", ext: "pdf" };

test("a previous SOA's attached document can be viewed and downloaded, even once deleted", async ({ page }) => {
  for (const extra of [{}, { deleted_at: new Date().toISOString() }]) {
    const billTo = unique("Previous SOA file E2E");
    const { id, body } = await addPreviousSoaWithFile(billTo, ATTACHED_PDF, extra);
    await open(page, `/admin/soa/${id}`);

    const view = page.getByRole("button", { name: "View attached document" });
    await expect(view).toHaveAttribute("href", `/admin/soa/${id}/pdf`);
    await expect(view).toHaveAttribute("target", "_blank");
    const opened = await page.request.get(`/admin/soa/${id}/pdf`);
    expect(opened.status()).toBe(200);
    expect(await opened.text()).toBe(body);

    await expect(page.getByRole("button", { name: "Download attached document" })).toHaveAttribute(
      "href",
      `/admin/soa/${id}/pdf?download=1`
    );
    // The storage link says whether the browser opens the file or saves it.
    for (const [query, disposition] of [["", "inline"], ["?download=1", "attachment"]]) {
      const redirect = await page.request.get(`/admin/soa/${id}/pdf${query}`, { maxRedirects: 0 });
      const link = new URL(redirect.headers()["location"]);
      expect(link.searchParams.get("response-content-disposition")).toMatch(new RegExp(`^${disposition};`));
      expect(link.searchParams.get("response-content-type")).toBe("application/pdf");
    }
    await removeStatement(billTo);
  }
});

test("a picked file doesn't open the saved one, and Word files only download", async ({ page }) => {
  const billTo = unique("Previous SOA picked file E2E");
  const { id } = await addPreviousSoaWithFile(billTo, ATTACHED_PDF);
  await open(page, `/admin/soa/${id}`);
  await page.locator('input[type="file"]').setInputFiles({
    name: "new.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 new"),
  });
  await expect(page.getByText("new.pdf")).toBeVisible();
  await expect(page.getByRole("button", { name: "View picked file" })).toBeVisible();
  await expect(page.getByRole("button", { name: "View attached document" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download attached document" })).toHaveCount(0);
  await removeStatement(billTo);

  const wordBillTo = unique("Previous SOA Word E2E");
  const word = await addPreviousSoaWithFile(wordBillTo, {
    name: "old-soa.doc",
    type: "application/msword",
    ext: "doc",
  });
  await open(page, `/admin/soa/${word.id}`);
  await expect(page.getByRole("button", { name: "Download attached document" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^View/ })).toHaveCount(0);
  await removeStatement(wordBillTo);
});

test("the customer can be switched, and every change is logged", async ({ page }) => {
  const billTo = unique("SOA switch E2E");
  const id = await addSoa(billTo);
  const { data: before } = await db().from("statements").select("contact_id").eq("id", id).single();
  const { data: first } = await db().from("contacts").select("name").eq("id", before!.contact_id!).single();
  const next = await addCustomer();
  await open(page, `/admin/soa/${id}`);
  await expect(page.getByText("The customer hasn't been changed.")).toBeVisible();

  await page.getByPlaceholder("Pick a customer from the CRM...").clear();
  await pickCustomer(page, next.name);
  await press(page, "Save Changes");
  await expect(page.getByText("Statement saved.")).toBeVisible();

  const { data: after } = await db().from("statements").select("contact_id").eq("id", id).single();
  expect(after!.contact_id).toBe(next.id);
  await page.reload();
  const history = page.locator("[data-slot='card']").filter({ hasText: "Customer history" });
  await expect(history.getByRole("listitem")).toHaveCount(1);
  await expect(history.getByRole("listitem")).toContainText(`Changed from ${first!.name} to ${next.name}`);

  await removeStatement(billTo);
  await db().from("contacts").delete().in("id", [before!.contact_id!]);
});
