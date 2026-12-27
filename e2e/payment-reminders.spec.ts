import { expect, test } from "@playwright/test";

import { db, mockRequests, resetMock, runCron, seedLead, unique } from "./helpers";
import { formatSoaNo } from "../lib/soa/soa-number";

/**
 * SOA payment reminders (lib/payment-reminders, actions/payment-reminders.ts):
 * the daily run inside /api/cron/follow-ups, and staff's "Send reminder"
 * and pause switch.
 */

function manilaDay(offset = 0): string {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

type ReminderOptions = {
  contactId?: string | null;
  name?: string;
  status?: "issued" | "confirmed";
  paused?: boolean;
  /** Days from today of the first payment (10,000 of 30,000). */
  firstDueIn?: number;
};

const created: string[] = [];

async function addStatement(o: ReminderOptions = {}) {
  const { data, error } = await db()
    .from("statements")
    .insert({
      contact_id: o.contactId ?? null,
      bill_to_name: o.name ?? unique("Reminder E2E"),
      issue_date: manilaDay(-20),
      line_items: [
        { section: "inclusion", description: "Tour package", priced: true, quantity: 1, unitPrice: 30000 },
      ],
      subtotal_amount: 30000,
      total_amount: 30000,
      installments: [
        { dueDate: manilaDay(o.firstDueIn ?? 3), label: "Downpayment", amount: 10000 },
        { dueDate: manilaDay(60), label: "Balance", amount: 20000 },
      ],
      status: o.status ?? "confirmed",
      reminders_paused: o.paused ?? false,
    })
    .select("id, soa_no, next_due_date")
    .single();
  if (error) throw error;
  created.push(data.id);
  return data as { id: string; soa_no: string; next_due_date: string };
}

type ResendBody = {
  to: string | string[];
  subject: string;
  html: string;
  attachments?: Array<{ filename: string }>;
};

async function singleEmailsTo(email: string): Promise<ResendBody[]> {
  return (await mockRequests())
    .filter((r) => r.path === "/resend/emails")
    .map((r) => r.body as ResendBody)
    .filter((b) => (Array.isArray(b.to) ? b.to[0] : b.to) === email);
}

async function reminderLog(statementId: string) {
  const { data, error } = await db()
    .from("statement_emails")
    .select("kind, status, reminder_step, reminder_due_date, sent_by_name, created_at")
    .eq("statement_id", statementId)
    .order("created_at");
  if (error) throw error;
  return data;
}

test.beforeEach(resetMock);

// Leftovers must never get reminders in other tests' cron runs.
test.afterAll(async () => {
  if (created.length > 0) {
    await db().from("statements").update({ reminders_paused: true }).in("id", created);
  }
});

test("the daily run reminds confirmed SOAs once per step, and skips the rest", async ({ request }) => {
  const lead = await seedLead({ stage: "confirmation" });
  const due = await addStatement({ contactId: lead.id, name: lead.name });
  const pausedLead = await seedLead({ stage: "confirmation" });
  await addStatement({ contactId: pausedLead.id, paused: true });
  const issuedLead = await seedLead({ stage: "confirmation" });
  await addStatement({ contactId: issuedLead.id, status: "issued" });
  const laterLead = await seedLead({ stage: "confirmation" });
  await addStatement({ contactId: laterLead.id, firstDueIn: 4 });

  await test.step("3 days before: the first reminder, with the SOA attached", async () => {
    const { status, body } = await runCron(request, "/api/cron/follow-ups");
    expect(status).toBe(200);
    expect(body.reminders.sent).toBeGreaterThanOrEqual(1);

    const [email, ...more] = await singleEmailsTo(lead.email!);
    expect(more).toHaveLength(0);
    expect(email.subject).toContain(`Payment reminder: ${formatSoaNo(due.soa_no)} is due on`);
    expect(email.html).toContain("₱10,000.00");
    expect(email.html).toContain("₱30,000.00");
    expect(email.attachments?.[0].filename).toBe(`${formatSoaNo(due.soa_no)}.pdf`);

    const log = await reminderLog(due.id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      kind: "reminder",
      status: "sent",
      reminder_step: "before",
      reminder_due_date: due.next_due_date,
      sent_by_name: "Automated reminder",
    });
  });

  await test.step("paused, unconfirmed and not-yet-due SOAs get nothing", async () => {
    expect(await singleEmailsTo(pausedLead.email!)).toHaveLength(0);
    expect(await singleEmailsTo(issuedLead.email!)).toHaveLength(0);
    expect(await singleEmailsTo(laterLead.email!)).toHaveLength(0);
  });

  await test.step("a second run the same day sends nothing new", async () => {
    await resetMock();
    await runCron(request, "/api/cron/follow-ups");
    expect(await singleEmailsTo(lead.email!)).toHaveLength(0);
    expect(await reminderLog(due.id)).toHaveLength(1);
  });

  await test.step("on the due date: the 'due today' reminder", async () => {
    // Move the payment to today, and the first reminder back 3 days.
    await db()
      .from("statement_emails")
      .update({ created_at: new Date(Date.now() - 3 * 86_400_000).toISOString() })
      .eq("statement_id", due.id);
    await db()
      .from("statements")
      .update({
        installments: [
          { dueDate: manilaDay(0), label: "Downpayment", amount: 10000 },
          { dueDate: manilaDay(60), label: "Balance", amount: 20000 },
        ],
      })
      .eq("id", due.id);
    // The first reminder was for the old date; mark it as this date's.
    await db()
      .from("statement_emails")
      .update({ reminder_due_date: manilaDay(0) })
      .eq("statement_id", due.id);

    await resetMock();
    await runCron(request, "/api/cron/follow-ups");
    const [email] = await singleEmailsTo(lead.email!);
    expect(email.subject).toBe(`Payment due today: ${formatSoaNo(due.soa_no)}`);
    expect((await reminderLog(due.id)).map((r) => r.reminder_step)).toEqual(["before", "due"]);
  });

  await test.step("once paid, reminders stop", async () => {
    await db().from("receipts").insert({
      statement_id: due.id,
      receipt_date: manilaDay(0),
      amount: 10000,
    });
    await db()
      .from("statement_emails")
      .update({ created_at: new Date(Date.now() - 3 * 86_400_000).toISOString() })
      .eq("statement_id", due.id);

    await resetMock();
    await runCron(request, "/api/cron/follow-ups");
    expect(await singleEmailsTo(lead.email!)).toHaveLength(0);
  });
});

test("staff can send a reminder by hand and pause automatic ones", async ({ page }) => {
  const lead = await seedLead({ stage: "confirmation" });
  const soa = await addStatement({ contactId: lead.id, name: lead.name, firstDueIn: -5 });

  await page.goto(`/admin/soa/${soa.id}`);
  await expect(page.getByTestId("payment-reminder-status")).toContainText("Reminders go out 3 days before");

  await test.step("the reminder is pre-filled and sent with the SOA", async () => {
    await page.getByRole("button", { name: "Send reminder" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("To")).toHaveValue(lead.email!);
    await expect(dialog.getByLabel("Subject")).toHaveValue(`Overdue payment: ${formatSoaNo(soa.soa_no)}`);
    await expect(dialog.getByLabel("Message")).toHaveValue(/your payment of ₱10,000\.00 for SOA-/);
    await dialog.getByRole("button", { name: "Send reminder" }).click();
    await expect(page.getByText(`Reminder for ${formatSoaNo(soa.soa_no)} sent to ${lead.email}.`)).toBeVisible();

    const [email] = await singleEmailsTo(lead.email!);
    expect(email.attachments?.[0].filename).toBe(`${formatSoaNo(soa.soa_no)}.pdf`);
    const [log] = await reminderLog(soa.id);
    expect(log).toMatchObject({ kind: "reminder", status: "sent", reminder_step: "manual" });
    await expect(page.getByText(`Payment reminder · ${lead.email}`)).toBeVisible();
  });

  await test.step("pausing stops automatic reminders for this SOA", async () => {
    await page.getByRole("switch", { name: "Automatic reminders" }).click();
    await expect(page.getByTestId("payment-reminder-status")).toContainText("paused");
    const { data } = await db().from("statements").select("reminders_paused").eq("id", soa.id).single();
    expect(data?.reminders_paused).toBe(true);
  });

  await test.step("the dashboard's overdue list has the button too", async () => {
    await page.goto("/admin/dashboard");
    const row = page.getByRole("listitem").filter({ hasText: formatSoaNo(soa.soa_no) });
    await expect(row.getByRole("button", { name: "Send reminder" })).toBeVisible();
  });
});
