import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { chat, db, metaLead, resetMock, rewindMessengerSync, runCron, setConversations, setLeadForms } from "./helpers";

/**
 * A person who is already in the CRM from Facebook (lead form or
 * Messenger) and is then added by hand, or the other way round, ends up as
 * ONE lead (20261130130000_match_leads_on_all_contact_details.sql).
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
    .insert({ name: `Carla Santos${run}`, email: `carla.${run}@example.com` })
    .select("id, name")
    .single();
  const psid = `psid_${randomUUID().slice(0, 12)}`;
  // Facebook shows her middle name; she types no email or phone.
  const chatName = `Carla Mae Santos${run}`;
  await setConversations([chat(psid, chatName, [{ from: "customer", text: "How much is Boracay?", minutesAgo: 5 }])]);
  await rewindMessengerSync(30);
  await runCron(request, "/api/cron/messenger-sync");

  await page.goto("/admin/crm");
  const todo = page.getByTestId("messenger-todo");
  await todo.getByRole("tab", { name: /Chats not matched yet/ }).click();
  const row = todo
    .getByTestId("unmatched-chat")
    .filter({ has: page.getByTestId("chat-name").getByText(chatName, { exact: true }) });
  await expect(row.getByTestId("likely-lead")).toContainText(lead!.name);

  // The likely lead is already picked: one click matches.
  await row.getByRole("button", { name: "Match to lead" }).click();
  await expect(page.getByText(`Chat matched to ${lead!.name}.`)).toBeVisible();
  await expect
    .poll(async () => (await db().from("contacts").select("messenger_psid").eq("id", lead!.id).single()).data?.messenger_psid)
    .toBe(psid);
});

// ---------------------------------------------------------------- edge cases

async function insertLead(fields: Record<string, unknown>) {
  const { data, error } = await db().from("contacts").insert(fields).select("id, name").single();
  if (error) throw error;
  return data as { id: string; name: string };
}

async function countByName(name: string) {
  const { count } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("name", name);
  return count ?? 0;
}

test.describe("Add / Edit Lead form", () => {
  test("editing a lead without changing its phone still saves (it isn't its own duplicate)", async ({ page }) => {
    const phone = mobile();
    const lead = await insertLead({ name: `E2E Self ${randomUUID().slice(0, 6)}`, phone });
    await page.goto(`/admin/crm/${lead.id}`);
    await page.getByRole("button", { name: "Edit Lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email").fill(`self.${randomUUID().slice(0, 6)}@example.com`);
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Contact updated.")).toBeVisible();
  });

  test("editing a lead to another lead's phone is stopped", async ({ page }) => {
    const taken = mobile();
    const other = await insertLead({ name: `E2E Taken ${randomUUID().slice(0, 6)}`, phone: taken });
    const lead = await insertLead({ name: `E2E Editing ${randomUUID().slice(0, 6)}`, phone: mobile() });
    await page.goto(`/admin/crm/${lead.id}`);
    await page.getByRole("button", { name: "Edit Lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Phone").fill(`+63 ${taken.slice(1)}`);
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog.getByText("A contact with this phone number already exists.")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Open the existing contact" })).toHaveAttribute(
      "href",
      `/admin/crm/${other.id}`
    );
    const { data } = await db().from("contacts").select("phone").eq("id", lead.id).single();
    expect(data?.phone).not.toContain(taken.slice(1));
  });

  test("a B2B lead's other number that another lead has is flagged on that row", async ({ page }) => {
    const taken = mobile();
    const other = await insertLead({ name: `E2E Other Has ${randomUUID().slice(0, 6)}`, phone: taken });
    const company = await insertLead({
      name: `E2E Company ${randomUUID().slice(0, 6)}`,
      email: `co.${randomUUID().slice(0, 6)}@example.com`,
      client_type: "b2b",
    });
    await page.goto(`/admin/crm/${company.id}`);
    await page.getByRole("button", { name: "Edit Lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add number" }).click();
    await dialog.getByLabel("Label").last().fill("Owner");
    await dialog.getByLabel("Other numbers").last().fill(taken);
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(dialog.getByText("A contact with this phone number already exists.")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Open the existing contact" })).toHaveAttribute(
      "href",
      `/admin/crm/${other.id}`
    );
  });

  test("an email that differs only in capitals is a duplicate", async ({ page }) => {
    const email = `case.${randomUUID().slice(0, 6)}@example.com`;
    await insertLead({ name: `E2E Case ${randomUUID().slice(0, 6)}`, email });
    const name = `E2E Case Again ${randomUUID().slice(0, 6)}`;
    await page.goto("/admin/crm");
    await page.getByRole("button", { name: "Add Lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Email").fill(email.toUpperCase());
    await dialog.getByRole("button", { name: "Add Lead" }).click();
    await expect(dialog.getByText("A contact with this email already exists.")).toBeVisible();
    expect(await countByName(name)).toBe(0);
  });

  test("short numbers (landline extensions, typos) aren't treated as the same person", async ({ page }) => {
    const short = `${Math.floor(1000000 + Math.random() * 8999999)}`; // 7 digits
    await insertLead({ name: `E2E Landline ${randomUUID().slice(0, 6)}`, phone: short });
    const name = `E2E Landline Two ${randomUUID().slice(0, 6)}`;
    await page.goto("/admin/crm");
    await page.getByRole("button", { name: "Add Lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Phone").fill(short);
    await dialog.getByRole("button", { name: "Add Lead" }).click();
    await page.waitForURL(/\/admin\/crm\/[0-9a-f-]{36}$/);
    expect(await countByName(name)).toBe(1);
  });
});

test.describe("Facebook lead forms", () => {
  test("email matching one lead and phone matching another: the email lead wins, no new lead", async ({ request }) => {
    const run = randomUUID().slice(0, 8);
    const name = `E2E Both ${run}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, ".");
    const phone = mobile();
    const byEmail = await insertLead({ name: `E2E By Email ${run}`, email: `${slug}@example.com` });
    await insertLead({ name: `E2E By Phone ${run}`, phone });
    await setLeadForms([
      {
        id: `${run}-form`,
        name: "E2E Match Form",
        leads: [
          metaLead(`${run}-lead`, `${run}-form`, name, {
            field_data: [
              { name: "full_name", values: [name] },
              { name: "email", values: [`${slug}@example.com`] },
              { name: "phone_number", values: [phone] },
            ],
          }),
        ],
      },
    ]);
    const { status, body } = await runCron(request, "/api/cron/meta-leads");
    expect(status, JSON.stringify(body)).toBe(200);
    const { data: inquiry } = await db().from("inquiries").select("contact_id").eq("external_id", `${run}-lead`).single();
    expect(inquiry?.contact_id).toBe(byEmail.id);
    expect(await countByName(name)).toBe(0);
  });

  test("a re-sync of the same lead doesn't add it twice", async ({ request }) => {
    const run = randomUUID().slice(0, 8);
    await setLeadForms([
      { id: `${run}-form`, name: "E2E Match Form", leads: [metaLead(`${run}-lead`, `${run}-form`, `E2E Resync ${run}`)] },
    ]);
    await runCron(request, "/api/cron/meta-leads");
    await runCron(request, "/api/cron/meta-leads");
    const { count } = await db()
      .from("inquiries")
      .select("id", { count: "exact", head: true })
      .eq("external_id", `${run}-lead`);
    expect(count).toBe(1);
    expect(await countByName(`E2E Resync ${run}`)).toBe(1);
  });
});

test.describe("Messenger chats", () => {
  async function syncChats(request: Parameters<typeof runCron>[0], chats: ReturnType<typeof chat>[]) {
    await setConversations(chats);
    await rewindMessengerSync(30);
    const { status, body } = await runCron(request, "/api/cron/messenger-sync");
    expect(status, JSON.stringify(body)).toBe(200);
  }

  async function chatRow(page: import("@playwright/test").Page, chatName: string) {
    await page.goto("/admin/crm");
    const todo = page.getByTestId("messenger-todo");
    await todo.getByRole("tab", { name: /Chats not matched yet/ }).click();
    return todo
      .getByTestId("unmatched-chat")
      .filter({ has: page.getByTestId("chat-name").getByText(chatName, { exact: true }) });
  }

  const psid = () => `psid_${randomUUID().slice(0, 12)}`;

  test("a chat typing a number from a lead's other numbers links by itself", async ({ request }) => {
    const phone = mobile();
    const lead = await insertLead({
      name: `E2E Other Num ${randomUUID().slice(0, 6)}`,
      email: `othernum.${randomUUID().slice(0, 6)}@example.com`,
      other_phones: [{ label: "Mobile", value: `+63 ${phone.slice(1)}` }],
    });
    const id = psid();
    await syncChats(request, [chat(id, "Someone", [{ from: "customer", text: `call me at ${phone}`, minutesAgo: 4 }])]);
    await expect
      .poll(async () => (await db().from("contacts").select("messenger_psid").eq("id", lead.id).single()).data?.messenger_psid)
      .toBe(id);
  });

  test("a number shared by two existing leads is NOT auto-linked to either", async ({ page, request }) => {
    const phone = mobile();
    const a = await insertLead({ name: `E2E Shared A ${randomUUID().slice(0, 6)}`, phone });
    const b = await insertLead({ name: `E2E Shared B ${randomUUID().slice(0, 6)}`, phone });
    const id = psid();
    const chatName = `E2E Shared Chat ${randomUUID().slice(0, 6)}`;
    await syncChats(request, [chat(id, chatName, [{ from: "customer", text: `my number ${phone}`, minutesAgo: 4 }])]);
    const { data } = await db().from("contacts").select("messenger_psid").in("id", [a.id, b.id]);
    expect(data?.every((row) => row.messenger_psid === null)).toBe(true);
    await expect(await chatRow(page, chatName)).toHaveCount(1);
  });

  test("two leads with the chat's name: both are named, neither is picked", async ({ page, request }) => {
    const run = randomUUID().slice(0, 6);
    const name = `Mark Diaz${run}`;
    await insertLead({ name, email: `mark1.${run}@example.com` });
    await insertLead({ name, email: `mark2.${run}@example.com` });
    await syncChats(request, [chat(psid(), name, [{ from: "customer", text: "hello", minutesAgo: 3 }])]);
    const row = await chatRow(page, name);
    await expect(row.getByTestId("likely-lead")).toContainText(`mark1.${run}@example.com`);
    await expect(row.getByTestId("likely-lead")).toContainText(`mark2.${run}@example.com`);
    await expect(row.getByRole("button", { name: "Match to lead" })).toBeDisabled();
  });

  test("accents and capitals don't stop a name match", async ({ page, request }) => {
    const run = randomUUID().slice(0, 6);
    const lead = await insertLead({ name: `Jose Pena${run}`, email: `jose.${run}@example.com` });
    const chatName = `JOSÉ PEÑA${run.toUpperCase()}`;
    await syncChats(request, [chat(psid(), chatName, [{ from: "customer", text: "hi", minutesAgo: 3 }])]);
    const row = await chatRow(page, chatName);
    await expect(row.getByTestId("likely-lead")).toContainText(lead.name);
  });

  test("no hint for a lead that already has a chat, or for a first name alone", async ({ page, request }) => {
    const run = randomUUID().slice(0, 6);
    await insertLead({
      name: `Rosa Cruz${run}`,
      email: `rosa.${run}@example.com`,
      messenger_psid: psid(),
    });
    await insertLead({ name: `Lito Ramos${run}`, email: `lito.${run}@example.com` });
    const rosaChat = `Rosa Cruz${run}`;
    const litoChat = `Lito${run}`;
    await syncChats(request, [
      chat(psid(), rosaChat, [{ from: "customer", text: "hi", minutesAgo: 3 }]),
      chat(psid(), litoChat, [{ from: "customer", text: "hi", minutesAgo: 2 }]),
    ]);
    await expect((await chatRow(page, rosaChat)).getByTestId("likely-lead")).toHaveCount(0);
    await expect((await chatRow(page, litoChat)).getByTestId("likely-lead")).toHaveCount(0);
  });
});
