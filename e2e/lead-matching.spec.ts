import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { chat, db, metaLead, resetMock, rewindMessengerSync, runCron, setConversations, setLeadForms } from "./helpers";

/**
 * A person who is already in the CRM from Facebook (lead form or
 * Messenger) and is then added by hand, or the other way round, ends up as
 * ONE lead (20261129130000_match_leads_on_all_contact_details.sql).
 */

test.beforeEach(async () => {
  await resetMock();
});

/** A unique Philippine mobile number, e.g. 0917 123 4567. */
function mobile() {
  return `0917${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
}

test("adding a lead by hand with the phone of a Facebook lead is stopped, with a link to it", async ({ page, request }) => {
  const run = randomUUID().slice(0, 8);
  const phone = mobile();
  const name = `E2E FB Phone ${run}`;
  // A Facebook lead form with only a phone, in +63 format.
  await setLeadForms([
    {
      id: `${run}-form`,
      name: "E2E Match Form",
      leads: [
        metaLead(`${run}-lead`, `${run}-form`, name, {
          field_data: [
            { name: "full_name", values: [name] },
            { name: "phone_number", values: [`+63${phone.slice(1)}`] },
          ],
        }),
      ],
    },
  ]);
  const { status, body } = await runCron(request, "/api/cron/meta-leads");
  expect(status, JSON.stringify(body)).toBe(200);
  const { data: inquiry } = await db().from("inquiries").select("contact_id").eq("external_id", `${run}-lead`).single();

  await page.goto("/admin/crm");
  await page.getByRole("button", { name: "Add Lead" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Phone").fill(`${phone.slice(0, 4)}-${phone.slice(4, 7)}-${phone.slice(7)}`);
  await dialog.getByRole("button", { name: "Add Lead" }).click();

  await expect(dialog.getByText("A contact with this phone number already exists.")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open the existing contact" })).toHaveAttribute(
    "href",
    `/admin/crm/${inquiry!.contact_id}`
  );
  const { count } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("name", name);
  expect(count).toBe(1);
});

test("a Facebook lead form with a lead's other email joins that lead", async ({ request }) => {
  const run = randomUUID().slice(0, 8);
  const name = `E2E Other Email ${run}`;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, ".");
  const { data: lead } = await db()
    .from("contacts")
    .insert({
      name,
      email: `work.${run}@example.com`,
      other_emails: [{ label: "Personal", value: `${slug}@example.com` }],
    })
    .select("id")
    .single();

  await setLeadForms([
    { id: `${run}-form`, name: "E2E Match Form", leads: [metaLead(`${run}-lead`, `${run}-form`, name)] },
  ]);
  const { status, body } = await runCron(request, "/api/cron/meta-leads");
  expect(status, JSON.stringify(body)).toBe(200);

  const { data: inquiry } = await db().from("inquiries").select("contact_id").eq("external_id", `${run}-lead`).single();
  expect(inquiry?.contact_id).toBe(lead!.id);
});

test("a chat from someone already added by hand points staff to that lead", async ({ page, request }) => {
  const run = randomUUID().slice(0, 6);
  const { data: lead } = await db()
    .from("contacts")
    .insert({ name: `Carla ${run} Santos`, email: `carla.${run}@example.com` })
    .select("id, name")
    .single();
  const psid = `psid_${randomUUID().slice(0, 12)}`;
  // Facebook shows her middle name; she types no email or phone.
  const chatName = `Carla Mae ${run} Santos`;
  await setConversations([chat(psid, chatName, [{ from: "customer", text: "How much is Boracay?", minutesAgo: 5 }])]);
  await rewindMessengerSync(30);
  await runCron(request, "/api/cron/messenger-sync");

  await page.goto("/admin/crm");
  const todo = page.getByTestId("messenger-todo");
  await todo.getByRole("tab", { name: /Chats not matched yet/ }).click();
  const row = todo.getByTestId("unmatched-chat").filter({ hasText: chatName });
  await expect(row.getByTestId("likely-lead")).toContainText(lead!.name);

  // The likely lead is already picked: one click matches.
  await row.getByRole("button", { name: "Match to lead" }).click();
  await expect(page.getByText(`Chat matched to ${lead!.name}.`)).toBeVisible();
  await expect
    .poll(async () => (await db().from("contacts").select("messenger_psid").eq("id", lead!.id).single()).data?.messenger_psid)
    .toBe(psid);
});
