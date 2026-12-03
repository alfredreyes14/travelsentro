import { expect, test } from "@playwright/test";

import { createStaff, db, logIn, mockRequests, resetMock, setUpTwoStep, unique } from "./helpers";

/** YYYY-MM-DD in Manila, `offset` days from today. */
function manilaDay(offset = 0): string {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

test("an SOA with VAT is confirmed, costed, receipted and shows on the dashboard", async ({ page }) => {
  await resetMock();
  const billTo = unique("Sales E2E");
  const departure = manilaDay(10);

  // --- Create: booking details, a line item, VAT and a GCash payment --------
  await page.goto("/admin/soa/new");
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.getByRole("combobox", { name: "Service" }).click();
  await page.getByRole("option", { name: "Tour Package" }).click();
  await page.getByLabel("Departure (optional)").fill(departure);
  await page.getByLabel("Pax (optional)").fill("2");
  await page.getByLabel("Description").first().fill("Coron 3D2N – Adult");
  await page.getByLabel("Qty").first().fill("2");
  await page.getByLabel("Unit price").first().fill("10000");
  await page.getByRole("checkbox", { name: "Add VAT (12%)" }).click();

  await page.getByRole("button", { name: "Add payment" }).click();
  await page.getByLabel("Amount").last().fill("5000");
  await page.getByRole("combobox", { name: "Method" }).click();
  await page.getByRole("option", { name: "GCash" }).click();
  await page.getByLabel("Reference (optional)").fill("GC-123");

  // 20,000 + 12% VAT = 22,400; less 5,000 paid.
  await expect(page.getByText("Add: VAT (12%)")).toBeVisible();
  await expect(page.getByText("₱22,400.00")).toBeVisible();
  await expect(page.getByText("₱17,400.00")).toBeVisible();

  await page.getByRole("button", { name: "Create Statement" }).click();
  await page.waitForURL(/\/admin\/soa\/[0-9a-f-]{36}$/);

  const { data: soa } = await db()
    .from("statements")
    .select("id, soa_no, status, subtotal_amount, tax_amount, total_amount, amount_paid, payments, taxes, service_type, travel_start, pax")
    .eq("bill_to_name", billTo)
    .single();
  expect(soa).toMatchObject({
    status: "issued",
    subtotal_amount: 20000,
    tax_amount: 2400,
    total_amount: 22400,
    amount_paid: 5000,
    service_type: "tour_package",
    travel_start: departure,
    pax: 2,
  });
  expect(soa!.taxes).toEqual([expect.objectContaining({ name: "VAT", rate: 12 })]);
  const [payment] = soa!.payments as Array<{ id: string; method: string; reference: string }>;
  expect(payment).toMatchObject({ method: "gcash", reference: "GC-123" });
  expect(payment.id).toBeTruthy();

  // --- Confirm ---------------------------------------------------------------
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByText("Booking confirmed. It now counts as a sale.")).toBeVisible();
  await expect(page.getByText(/^Counts as a sale\./)).toBeVisible();

  // --- Costs: one lump sum; profit = (22,400 - 2,400) - 15,000 ----------------
  await page.getByRole("button", { name: "Add cost" }).click();
  const costs = page.locator("form").filter({ hasText: "Less: costs" });
  await costs.getByLabel("Amount").fill("15000");
  await expect(costs.getByText("Profit (25% margin)")).toBeVisible();
  await expect(costs.getByText("₱5,000.00")).toBeVisible();
  await costs.getByRole("button", { name: "Save costs" }).click();
  await expect(page.getByText("Costs saved.")).toBeVisible();
  const { data: cost } = await db()
    .from("statement_costs")
    .select("total_cost")
    .eq("statement_id", soa!.id)
    .single();
  expect(cost?.total_cost).toBe(15000);

  // --- Receipt for the payment -------------------------------------------------
  await page.getByRole("button", { name: "Send receipt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("To").fill("customer@example.com");
  await dialog.getByRole("button", { name: "Send receipt" }).click();
  await expect(page.getByText(/Receipt AR-\d{6} sent to customer@example.com/)).toBeVisible();

  const sent = (await mockRequests()).filter((r) => r.path === "/resend/emails");
  const receiptEmail = sent.at(-1)?.body as { subject: string; attachments: Array<{ filename: string }> };
  expect(receiptEmail.subject).toMatch(/^Acknowledgement Receipt AR-\d{6}/);
  expect(receiptEmail.attachments[0].filename).toMatch(/^AR-\d{6}\.pdf$/);

  // --- Dashboard ------------------------------------------------------------------
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Sales Dashboard" })).toBeVisible();
  const departures = page.locator("[data-slot='card']").filter({ hasText: "Departing in the next 30 days" });
  await expect(departures.getByRole("link", { name: soa!.soa_no })).toBeVisible();

  // Cancelling takes it off the dashboard's sales.
  await page.goto(`/admin/soa/${soa!.id}`);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel statement" }).click();
  await expect(page.getByText("Statement cancelled.")).toBeVisible();
  await page.goto("/admin/dashboard");
  await expect(
    page.locator("[data-slot='card']").filter({ hasText: "Departing in the next 30 days" }).getByRole("link", { name: soa!.soa_no })
  ).toHaveCount(0);

  await db().from("statements").delete().eq("id", soa!.id);
});

test("staff without Costs can't see costs, and only admins see the dashboard and taxes", async ({ browser }) => {
  const { data: soa } = await db()
    .from("statements")
    .insert({
      bill_to_name: unique("Costs Hidden"),
      kind: "generated",
      line_items: [{ description: "Tour", quantity: 1, unitPrice: 1000 }],
      subtotal_amount: 1000,
      total_amount: 1000,
    })
    .select("id")
    .single();
  await db().from("statement_costs").insert({
    statement_id: soa!.id,
    lines: [{ description: "Hotel", amount: 700 }],
    total_cost: 700,
  });

  const staff = await createStaff({ soa: { read: true, update: true } });
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const staffPage = await context.newPage();
  try {
    await logIn(staffPage, staff.email, staff.password);
    await setUpTwoStep(staffPage);

    await staffPage.goto(`/admin/soa/${soa!.id}`);
    await expect(staffPage.getByRole("button", { name: "Confirm booking" })).toBeVisible();
    await expect(staffPage.getByText("Costs & profit")).toHaveCount(0);

    for (const path of ["/admin/dashboard", "/admin/variables/taxes-and-fees", "/admin/variables/usd-conversion"]) {
      await staffPage.goto(path);
      await expect(staffPage.getByRole("heading", { name: "Permission Denied" })).toBeVisible();
    }
    const nav = staffPage.locator("[data-sidebar='content']");
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveCount(0);
  } finally {
    await context.close();
    await db().auth.admin.deleteUser(staff.id);
    await db().from("statements").delete().eq("id", soa!.id);
  }
});
