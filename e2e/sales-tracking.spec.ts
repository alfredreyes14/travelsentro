import { expect, test } from "@playwright/test";

import {
  createStaff,
  db,
  logIn,
  mockRequests,
  pickCustomer,
  resetMock,
  seedLead,
  setUpTwoStep,
  unique,
} from "./helpers";
import { formatSoaNo } from "../lib/soa/soa-number";
import { formatReceiptNo } from "../lib/receipts/receipt-number";

/** YYYY-MM-DD in Manila, `offset` days from today. */
function manilaDay(offset = 0): string {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

test("an SOA with VAT is costed, confirmed by its receipt and shows on the dashboard", async ({ page }) => {
  await resetMock();
  const billTo = unique("Sales E2E");
  const departure = manilaDay(10);
  const customer = await seedLead({ name: unique("Sales Customer"), inquiry: false });

  // --- Create: booking details, a line item and VAT ---------------------------
  await page.goto("/admin/soa/new");
  await pickCustomer(page, customer.name);
  await page.getByLabel("Bill to", { exact: true }).fill(billTo);
  await page.getByRole("combobox", { name: "Service" }).click();
  await page.getByRole("option", { name: "Tour Package" }).click();
  await page.getByLabel("Departure (optional)").fill(departure);
  await page.getByLabel("Pax (optional)").fill("2");
  // Exact: the SOA itself also has a "Description (optional)" field.
  await page.getByLabel("Description", { exact: true }).first().fill("Coron 3D2N – Adult");
  await page.getByLabel("Qty").first().fill("2");
  await page.getByLabel("Unit price").first().fill("10000");
  await page.getByRole("checkbox", { name: "Add VAT (12%)" }).click();

  // Payments aren't typed on the SOA: they are receipts, made after it exists.
  await expect(page.getByText("Create the statement first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add payment" })).toHaveCount(0);

  // 20,000 + 12% VAT = 22,400.
  await expect(page.getByText("Add: VAT (12%)")).toBeVisible();
  await expect(page.getByText("₱22,400.00").first()).toBeVisible();

  await page.getByRole("button", { name: "Create Statement" }).click();
  await page.waitForURL(/\/admin\/soa\/[0-9a-f-]{36}$/);

  const { data: soa } = await db()
    .from("statements")
    .select("id, soa_no, status, subtotal_amount, tax_amount, total_amount, amount_paid, taxes, service_type, travel_start, pax")
    .eq("bill_to_name", billTo)
    .single();
  expect(soa).toMatchObject({
    status: "issued",
    subtotal_amount: 20000,
    tax_amount: 2400,
    total_amount: 22400,
    amount_paid: 0,
    service_type: "tour_package",
    travel_start: departure,
    pax: 2,
  });
  expect(soa!.taxes).toEqual([expect.objectContaining({ name: "VAT", rate: 12 })]);

  // No manual confirm: an SOA becomes a sale when an AR is added.
  await expect(page.getByText(/^Waiting on the client\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm booking" })).toHaveCount(0);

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

  // --- A GCash downpayment, as a receipt for this SOA ----------------------------
  await page.getByRole("button", { name: "New receipt for this SOA" }).click();
  await page.waitForURL(/\/admin\/receipts\/new\?soa=/);
  await expect(page.getByText(`${formatSoaNo(soa!.soa_no)} total amount`)).toBeVisible();
  await page.getByLabel("Amount").fill("5000");
  await page.getByRole("combobox", { name: "Method" }).click();
  await page.getByRole("option", { name: "GCash" }).click();
  await page.getByLabel("Reference (optional)").fill("GC-123");
  // 22,400 less 5,000.
  await expect(page.getByText("₱17,400.00")).toBeVisible();
  await page.getByRole("button", { name: "Create Receipt" }).click();
  await page.waitForURL(/\/admin\/receipts\/[0-9a-f-]{36}$/);

  const { data: receipt } = await db()
    .from("receipts")
    .select("receipt_no, receipt_date, amount, method, reference")
    .eq("statement_id", soa!.id)
    .single();
  const year = manilaDay().slice(0, 4);
  expect(receipt).toMatchObject({ receipt_date: manilaDay(), amount: 5000, method: "gcash", reference: "GC-123" });
  expect(receipt!.receipt_no).toMatch(new RegExp(`^${year.slice(2)}-\\d{6,}$`));
  const { data: paid } = await db()
    .from("statements")
    .select("amount_paid, balance, status, confirmed_at")
    .eq("id", soa!.id)
    .single();
  expect(paid).toMatchObject({ amount_paid: 5000, balance: 17400, status: "confirmed" });
  expect(paid!.confirmed_at).not.toBeNull();

  await page.getByRole("button", { name: "Email" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("To").fill("customer@example.com");
  await dialog.getByRole("button", { name: "Send receipt" }).click();
  await expect(page.getByText(`${formatReceiptNo(receipt!.receipt_no)} sent to customer@example.com.`)).toBeVisible();

  const sent = (await mockRequests()).filter((r) => r.path === "/resend/emails");
  const receiptEmail = sent.at(-1)?.body as { subject: string; attachments: Array<{ filename: string }> };
  expect(receiptEmail.subject).toBe(`Acknowledgement Receipt ${receipt!.receipt_no} – TravelSentro`);
  expect(receiptEmail.attachments[0].filename).toBe(`${formatReceiptNo(receipt!.receipt_no)}.pdf`);

  // The SOA lists it as its payment.
  await page.goto(`/admin/soa/${soa!.id}`);
  await expect(page.getByRole("link", { name: receipt!.receipt_no })).toBeVisible();
  await expect(page.getByText("₱17,400.00").first()).toBeVisible();
  await expect(page.getByText(/^Counts as a sale\./)).toBeVisible();

  // --- Dashboard ------------------------------------------------------------------
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Sales Dashboard" })).toBeVisible();
  const departures = page.locator("[data-slot='card']").filter({ hasText: "Departing in the next 30 days" });
  // Only the first 5 show at first; other tests' trips can come before this one.
  const showMore = departures.getByText(/^Show \d+ more$/);
  if (await showMore.isVisible()) await showMore.click();
  await expect(departures.getByRole("link", { name: formatSoaNo(soa!.soa_no) })).toBeVisible();

  // The margin names the chosen period, and the old breakdown card is gone.
  await expect(page.getByText(/% margin this month · from \d+ of \d+ sales with costs entered/)).toBeVisible();
  await expect(page.getByText("How the numbers add up")).toHaveCount(0);

  // The customer booked this month, so their source has at least one booked lead.
  const conversion = page.locator("[data-slot='card']").filter({ hasText: "Lead sources and conversion" });
  await expect(conversion.getByRole("row", { name: /Added by staff/ }).getByRole("cell").nth(2)).not.toHaveText("0");

  // The charts follow the chosen period and show a day's amounts on hover and with the keyboard.
  for (const [title, ...labels] of [
    ["Sales and cash collected this month", "Net sales", "Cash collected"],
    ["Sales less costs", "Sales", "Total costs", "Profit", "Supplier costs", "Business costs"],
    ["New leads and bookings this month", "New leads", "Bookings"],
  ]) {
    const card = page.locator("[data-slot='card']").filter({ hasText: title });
    const plot = card.getByRole("group", { name: /per day this month/ });
    const tooltip = card.locator("[data-slot='chart-tooltip']");
    await plot.hover();
    for (const label of labels) await expect(tooltip).toContainText(label);
    await page.getByRole("heading", { name: "Sales Dashboard" }).hover();
    await expect(tooltip).toHaveCount(0);
    await plot.focus();
    await page.keyboard.press("End");
    await expect(tooltip).toContainText(manilaDay().slice(0, 4));
    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);
  }

  await page.goto("/admin/dashboard?range=last_12_months");
  await expect(page.getByText(/% margin in the last 12 months ·/)).toBeVisible();
  await expect(page.getByRole("group", { name: /per month in the last 12 months/ })).toHaveCount(3);

  // Changing the period changes the card labels, the charts and the date boxes.
  await page.getByRole("button", { name: "This quarter" }).click();
  await page.waitForURL(/range=this_quarter/);
  for (const label of ["Net sales", "Cash collected", "Profit", "Still owed on sales"]) {
    await expect(page.getByText(`${label} this quarter`, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("group", { name: /per week this quarter/ })).toHaveCount(3);
  await expect(page.getByLabel("From")).toHaveValue(/-(01|04|07|10)-01$/);

  // Cancelling takes it off the dashboard's sales.
  await page.goto(`/admin/soa/${soa!.id}`);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel statement" }).click();
  await expect(page.getByText("Statement cancelled.")).toBeVisible();
  await page.goto("/admin/dashboard");
  await expect(
    page.locator("[data-slot='card']").filter({ hasText: "Departing in the next 30 days" }).getByRole("link", { name: formatSoaNo(soa!.soa_no) })
  ).toHaveCount(0);

  // Undoing the cancel lands back on Confirmed: it still has its receipt.
  await page.goto(`/admin/soa/${soa!.id}`);
  await page.getByRole("button", { name: "Undo cancel" }).click();
  await expect(page.getByText("Cancellation undone.")).toBeVisible();
  await expect(page.getByText(/^Counts as a sale\./)).toBeVisible();

  // Receipts first: an SOA with receipts can't be removed.
  await db().from("receipts").delete().eq("statement_id", soa!.id);
  await db().from("statements").delete().eq("id", soa!.id);
  await db().from("contacts").delete().eq("id", customer.id);
});

test("Data to fix links to the SOAs with missing costs, no service or a late confirmation", async ({ page }) => {
  // A month no other test uses, so other tests' sales don't fill the capped lists.
  const month = { from: "2031-05-01", to: "2031-05-31", day: "2031-05-15" };
  const customer = await seedLead({ name: unique("Gap Customer"), inquiry: false });
  const row = (status: string, issueDate: string) => ({
    contact_id: customer.id,
    bill_to_name: unique("Gap E2E"),
    issue_date: issueDate,
    subtotal_amount: 1000,
    total_amount: 1000,
    status,
  });
  const { data: soas, error } = await db()
    .from("statements")
    .insert([row("confirmed", month.day), row("issued", manilaDay(-31))])
    .select("id, soa_no, bill_to_name, status");
  if (error) throw error;
  const sale = soas.find((s) => s.status === "confirmed")!;
  const stale = soas.find((s) => s.status === "issued")!;
  const linkName = (s: typeof sale) => `${formatSoaNo(s.soa_no)} · ${s.bill_to_name}`;

  try {
    await page.goto(`/admin/dashboard?from=${month.from}&to=${month.to}`);
    const lines = page.locator("[data-slot='card']").filter({ hasText: "Data to fix" }).getByRole("listitem");
    await expect(lines.filter({ hasText: "no service set" }).getByRole("link", { name: linkName(sale) })).toBeVisible();
    await expect(lines.filter({ hasText: "Issued for over 30 days" }).getByRole("link", { name: linkName(stale) })).toBeVisible();

    await lines.filter({ hasText: "no costs entered" }).getByRole("link", { name: linkName(sale) }).click();
    await page.waitForURL(`**/admin/soa/${sale.id}`);
    await expect(page.getByRole("heading", { name: "Costs & profit" })).toBeVisible();
  } finally {
    await db().from("statements").delete().in("id", soas.map((s) => s.id));
    await db().from("contacts").delete().eq("id", customer.id);
  }
});

test("business costs are added, changed and deleted, and come off the profit chart", async ({ page }) => {
  // A month no other test uses, so the totals are only this test's.
  const month = { from: "2031-08-01", to: "2031-08-31" };
  const dashboard = `/admin/dashboard?from=${month.from}&to=${month.to}`;
  const rent = unique("Office rent");
  const customer = await seedLead({ name: unique("Profit Customer"), inquiry: false });
  const sale = (total: number) => ({
    contact_id: customer.id,
    bill_to_name: unique("Profit E2E"),
    issue_date: "2031-08-15",
    subtotal_amount: total,
    total_amount: total,
    status: "confirmed",
  });
  // One sale with costs (profit 5,000), one without: it must not add 9,000 of profit.
  const { data: soas, error } = await db()
    .from("statements")
    .insert([sale(20000), sale(9000)])
    .select("id, total_amount");
  if (error) throw error;
  await db().from("statement_costs").insert({
    statement_id: soas.find((s) => s.total_amount === 20000)!.id,
    lines: [{ description: "Hotel", amount: 15000 }],
    total_cost: 15000,
  });
  const tile = page.getByText(/from sales less/);
  const row = (name: string) => page.locator("table").first().getByRole("row", { name });

  try {
    // No business costs: they count as 0.
    await page.goto(dashboard);
    await expect(tile).toContainText("₱5,000.00 from sales less ₱0.00 business costs");

    // --- Add -------------------------------------------------------------------
    await page.goto("/admin/business-costs");
    await page.getByRole("button", { name: "Add cost" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add cost" }).click();
    await expect(dialog.getByText("Please describe this cost")).toBeVisible();
    await dialog.getByLabel("What was it for?").fill(rent);
    await dialog.getByLabel("Date").fill("2031-08-15");
    await dialog.getByLabel("Amount (₱)").fill("7000.50");
    await dialog.getByRole("button", { name: "Add cost" }).click();
    // Dated in another year: the page moves to that year.
    await page.waitForURL(/year=2031/);
    await expect(page.getByRole("heading", { name: "August 2031" })).toBeVisible();
    await expect(page.getByText(rent)).toBeVisible();

    // --- Profit: 5,000 - 7,000.50, on the tile, the chart and the table ----------
    await page.goto(dashboard);
    await expect(tile).toContainText("₱5,000.00 from sales less ₱7,000.50 business costs");
    const chart = page.locator("[data-slot='card']").filter({ hasText: "Sales less costs" });
    await expect(chart.getByText("1 sale (₱9,000.00) not counted: no supplier costs entered.")).toBeVisible();
    await expect(chart.locator("svg text", { hasText: /^-₱2K$/ })).toBeVisible();
    await page.getByText("Show as a table").first().click();
    await expect(row("Aug 15, 2031")).toContainText("₱7,000.50");
    await expect(row("Aug 15, 2031")).toContainText(/2,000\.50 \(1\/2\)/);

    // By month, the profit or loss is printed above the bars.
    await page.goto("/admin/dashboard?from=2031-01-01&to=2031-12-31");
    await expect(chart.locator("svg text", { hasText: /^-₱2K$/ })).toBeVisible();

    // --- Change, then delete -----------------------------------------------------
    await page.goto("/admin/business-costs?year=2031");
    await page.getByRole("button", { name: `Edit ${rent}` }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Amount (₱)").fill("1000");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Cost saved.")).toBeVisible();
    await page.goto(dashboard);
    await expect(tile).toContainText("less ₱1,000.00 business costs");

    await page.goto("/admin/business-costs?year=2031");
    await page.getByRole("button", { name: `Delete ${rent}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Cost deleted.")).toBeVisible();
    await page.goto(dashboard);
    await expect(tile).toContainText("less ₱0.00 business costs");
  } finally {
    await db().from("business_costs").delete().eq("description", rent);
    await db().from("statements").delete().in("id", soas.map((s) => s.id));
    await db().from("contacts").delete().eq("id", customer.id);
  }
});

test("What was sold names sales by service, matching typed ones in any case", async ({ page }) => {
  // A month no other test uses.
  const month = { from: "2031-07-01", to: "2031-07-31", day: "2031-07-15" };
  const row = (service_type: string | null, service_other: string | null, total: number) => ({
    bill_to_name: unique("Sold E2E"),
    description: "Not a service",
    issue_date: month.day,
    subtotal_amount: total,
    total_amount: total,
    status: "confirmed",
    service_type,
    service_other,
  });
  const { data: soas, error } = await db()
    .from("statements")
    .insert([
      row("other", "Dummy Ticket", 1000),
      row("other", "dummy  ticket", 500),
      row("visa_services", null, 700),
      row(null, null, 300),
    ])
    .select("id");
  if (error) throw error;

  try {
    await page.goto(`/admin/dashboard?from=${month.from}&to=${month.to}`);
    const card = page.locator("[data-slot='card']").filter({ hasText: "What was sold" });
    await expect(card.getByText("Dummy Ticket", { exact: true })).toHaveCount(1);
    await expect(card.getByText("₱1,500.00")).toBeVisible();
    await expect(card.getByText("Visa Services", { exact: true })).toBeVisible();
    await expect(card.getByText("Not a service")).toHaveCount(0);
    await expect(card.getByText(/not shown above: no service set/)).toBeVisible();
  } finally {
    await db().from("statements").delete().in("id", soas.map((s) => s.id));
  }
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
    await expect(staffPage.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await expect(staffPage.getByText("Costs & profit")).toHaveCount(0);

    for (const path of ["/admin/dashboard", "/admin/business-costs", "/admin/variables/taxes-and-fees", "/admin/variables/usd-conversion"]) {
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
