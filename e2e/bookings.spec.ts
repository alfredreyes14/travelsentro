import { expect, test, type Page } from "@playwright/test";

import { db, seedLead, unique } from "./helpers";
import { formatSoaNo } from "../lib/soa/soa-number";

/**
 * A lead's Bookings card (their confirmed SOAs) and the one-booking-per-trip
 * guardrail (20261217130000_one_booking_per_trip.sql): a B2C lead can't have
 * two confirmed SOAs for the same service, package and departure date.
 * B2B leads (agencies) can.
 */

/** YYYY-MM-DD in Manila, `offset` days from today. */
function manilaDay(offset = 0): string {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

async function addSoa(o: {
  contactId: string | null;
  name: string;
  departure: string;
  status?: "issued" | "confirmed";
  total?: number;
}) {
  const total = o.total ?? 20000;
  const { data, error } = await db()
    .from("statements")
    .insert({
      contact_id: o.contactId,
      bill_to_name: o.name,
      issue_date: manilaDay(),
      subtotal_amount: total,
      total_amount: total,
      service_type: "custom_tour",
      travel_start: o.departure,
      pax: 2,
      status: o.status ?? "issued",
    })
    .select("id, soa_no")
    .single();
  if (error) throw error;
  return data as { id: string; soa_no: string };
}

async function statusOf(id: string) {
  const { data } = await db().from("statements").select("status").eq("id", id).single();
  return data?.status;
}

async function receiptCount(statementId: string) {
  const { count } = await db()
    .from("receipts")
    .select("id", { count: "exact", head: true })
    .eq("statement_id", statementId);
  return count ?? 0;
}

/**
 * Staff confirm a booking by adding its first AR (20261214130000_ar_confirms_soa.sql).
 * Leaves the page on the receipt form, so a refusal shows there.
 */
async function addReceiptInUi(page: Page, statementId: string) {
  await page.goto(`/admin/receipts/new?soa=${statementId}`);
  await page.getByLabel("Date received").fill(manilaDay());
  await page.getByLabel("Amount").fill("5000");
  await page.getByRole("combobox", { name: "Method" }).click();
  await page.getByRole("option", { name: "GCash" }).click();
  await page.getByRole("button", { name: "Create Receipt" }).click();
}

async function confirmWithReceipt(page: Page, statementId: string) {
  await addReceiptInUi(page, statementId);
  await page.waitForURL(/\/admin\/receipts\/[0-9a-f-]{36}$/);
  expect(await statusOf(statementId)).toBe("confirmed");
}

const bookingsCard = (page: Page) =>
  page.locator('[data-slot="card"]').filter({ has: page.getByText("Bookings", { exact: true }) });

test("confirmed SOAs show as bookings, and an AR can't confirm a 2nd SOA for the same trip", async ({ page }) => {
  const lead = await seedLead({ name: unique("E2E Booker") });
  const departure = manilaDay(20);
  const first = await addSoa({ contactId: lead.id, name: lead.name, departure });
  const second = await addSoa({ contactId: lead.id, name: lead.name, departure });

  // No bookings while every SOA is only issued.
  await page.goto(`/admin/crm/${lead.id}`);
  await expect(bookingsCard(page)).toContainText("No bookings yet.");

  // --- First SOA confirmed by its AR: one booking ---------------------------
  await confirmWithReceipt(page, first.id);

  await page.goto(`/admin/crm/${lead.id}`);
  const card = bookingsCard(page);
  await expect(card).toContainText("1 booking");
  await expect(card.getByRole("listitem")).toHaveCount(1);
  await expect(card.getByRole("listitem").first()).toContainText("Custom Tour");
  await expect(card.getByRole("listitem").first()).toContainText("2 pax");
  await expect(card.getByRole("listitem").first()).toContainText("Upcoming");
  await expect(card.getByRole("link", { name: formatSoaNo(first.soa_no) })).toBeVisible();

  // --- Second SOA, same trip: its AR is refused -----------------------------
  await addReceiptInUi(page, second.id);
  await expect(
    page.getByText(`This lead already has a confirmed booking for this trip (${formatSoaNo(first.soa_no)})`)
  ).toBeVisible();
  await expect(page.getByText("Add this receipt to that SOA instead.")).toBeVisible();
  expect(await statusOf(second.id)).toBe("issued");
  expect(await receiptCount(second.id)).toBe(0);

  await page.goto(`/admin/crm/${lead.id}`);
  await expect(bookingsCard(page).getByRole("listitem")).toHaveCount(1);

  // --- A different departure is a different trip: allowed ------------------
  await db().from("statements").update({ travel_start: manilaDay(40) }).eq("id", second.id);
  await confirmWithReceipt(page, second.id);

  await page.goto(`/admin/crm/${lead.id}`);
  await expect(bookingsCard(page)).toContainText("2 bookings");
  await expect(bookingsCard(page).getByRole("listitem")).toHaveCount(2);
  // Soonest trip first.
  await expect(bookingsCard(page).getByRole("listitem").first()).toContainText(formatSoaNo(first.soa_no));
});

test("the database blocks every way of making a duplicate booking for a B2C lead", async () => {
  const lead = await seedLead({ name: unique("E2E Guardrail") });
  const departure = manilaDay(15);
  const booked = await addSoa({ contactId: lead.id, name: lead.name, departure, status: "confirmed" });

  // Inserting a confirmed duplicate.
  const insert = await db().from("statements").insert({
    contact_id: lead.id,
    bill_to_name: lead.name,
    subtotal_amount: 1000,
    total_amount: 1000,
    service_type: "custom_tour",
    travel_start: departure,
    status: "confirmed",
  });
  expect(insert.error?.hint).toBe("duplicate_booking");
  expect(insert.error?.details).toBe(booked.soa_no);

  // Moving another confirmed SOA onto the same departure date.
  const other = await addSoa({ contactId: lead.id, name: lead.name, departure: manilaDay(30), status: "confirmed" });
  const move = await db().from("statements").update({ travel_start: departure }).eq("id", other.id);
  expect(move.error?.hint).toBe("duplicate_booking");

  // Linking a confirmed, unlinked SOA for the same trip to the lead.
  const loose = await addSoa({ contactId: null, name: lead.name, departure, status: "confirmed" });
  const link = await db().from("statements").update({ contact_id: lead.id }).eq("id", loose.id);
  expect(link.error?.hint).toBe("duplicate_booking");

  // An AR confirming an issued SOA for the same trip (the trigger used to
  // run before the AR's confirm, so this got through).
  const pending = await addSoa({ contactId: lead.id, name: lead.name, departure });
  const receipt = await db()
    .from("receipts")
    .insert({ statement_id: pending.id, receipt_date: manilaDay(), amount: 1000 });
  expect(receipt.error?.hint).toBe("duplicate_booking");
  expect(await statusOf(pending.id)).toBe("issued");

  // Restoring a deleted confirmed SOA for the same trip.
  const parked = await addSoa({ contactId: lead.id, name: lead.name, departure: manilaDay(45), status: "confirmed" });
  await db().from("statements").update({ deleted_at: new Date().toISOString() }).eq("id", parked.id);
  await db().from("statements").update({ travel_start: departure }).eq("id", parked.id);
  const restore = await db().from("statements").update({ deleted_at: null }).eq("id", parked.id);
  expect(restore.error?.hint).toBe("duplicate_booking");

  // Unrelated edits to the existing booking still work.
  const edit = await db().from("statements").update({ remarks: "Window seats" }).eq("id", booked.id);
  expect(edit.error).toBeNull();

  // Once the first booking is cancelled, the trip can be booked again.
  await db().from("statements").update({ status: "cancelled", cancel_reason: "Rebooked" }).eq("id", booked.id);
  const rebook = await db().from("statements").update({ travel_start: departure }).eq("id", other.id);
  expect(rebook.error).toBeNull();
});

test("Other services on the same date are one trip only when the typed text matches", async () => {
  const lead = await seedLead({ name: unique("E2E Other Services") });
  const departure = manilaDay(15);
  const confirm = (serviceOther: string) =>
    db()
      .from("statements")
      .insert({
        contact_id: lead.id,
        bill_to_name: lead.name,
        subtotal_amount: 1000,
        total_amount: 1000,
        service_type: "other",
        service_other: serviceOther,
        travel_start: departure,
        status: "confirmed",
      })
      .select("id, soa_no")
      .single();

  const ticket = await confirm("Dummy Ticket");
  expect(ticket.error).toBeNull();
  const insurance = await confirm("Travel Insurance");
  expect(insurance.error).toBeNull();

  const again = await confirm("dummy  ticket");
  expect(again.error?.hint).toBe("duplicate_booking");
  expect(again.error?.details).toBe(ticket.data!.soa_no);

  // Retyping one into the other is refused too; changing only its case isn't.
  const retype = await db().from("statements").update({ service_other: "DUMMY TICKET" }).eq("id", insurance.data!.id);
  expect(retype.error?.hint).toBe("duplicate_booking");
  const recase = await db().from("statements").update({ service_other: "travel insurance" }).eq("id", insurance.data!.id);
  expect(recase.error).toBeNull();
});

test("a B2B lead (agency) can confirm two SOAs for the same trip", async () => {
  const agency = await seedLead({ name: unique("E2E Agency"), clientType: "b2b" });
  const departure = manilaDay(25);
  await addSoa({ contactId: agency.id, name: agency.name, departure, status: "confirmed" });
  const groupB = await db().from("statements").insert({
    contact_id: agency.id,
    bill_to_name: agency.name,
    subtotal_amount: 5000,
    total_amount: 5000,
    service_type: "custom_tour",
    travel_start: departure,
    status: "confirmed",
  });
  expect(groupB.error).toBeNull();
});
