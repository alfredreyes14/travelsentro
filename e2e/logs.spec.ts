import { expect, test } from "@playwright/test";

import { createStaff, daysAgo, db, logIn, runCron, setUpTwoStep } from "./helpers";

/**
 * The admin Logs page (/admin/logs): admin-only, and the nightly clean-up
 * deletes activity entries after 180 days and run entries after 30 days
 * (lib/logs/retention.ts).
 */

test("the nightly clean-up deletes old Logs page entries", async ({ request }) => {
  const { data: activity, error: activityError } = await db()
    .from("activity_log")
    .insert([
      { created_at: daysAgo(181), action: "bulk_email", contact_ids: [], details: { e2e: "old" } },
      { created_at: daysAgo(179), action: "bulk_email", contact_ids: [], details: { e2e: "recent" } },
    ])
    .select("id");
  if (activityError) throw activityError;

  const { data: followUpRuns, error: followUpError } = await db()
    .from("follow_up_runs")
    .insert([
      { started_at: daysAgo(31), status: "success" },
      { started_at: daysAgo(29), status: "success" },
    ])
    .select("id");
  if (followUpError) throw followUpError;

  const { data: syncRuns, error: syncError } = await db()
    .from("meta_lead_sync_runs")
    .insert([
      { started_at: daysAgo(31), trigger: "cron", status: "success" },
      { started_at: daysAgo(29), trigger: "cron", status: "success" },
    ])
    .select("id");
  if (syncError) throw syncError;

  const { status, body } = await runCron(request, "/api/cron/lead-cleanup");
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.logs.failed).toEqual([]);

  for (const [table, rows] of [
    ["activity_log", activity],
    ["follow_up_runs", followUpRuns],
    ["meta_lead_sync_runs", syncRuns],
  ] as const) {
    const [old, recent] = rows.map((row) => row.id);
    const { data } = await db().from(table).select("id").in("id", [old, recent]);
    expect(data?.map((row) => row.id), table).toEqual([recent]);
  }
});

test("staff with Leads access can't open the Logs page or see links to it", async ({ browser }) => {
  const staff = await createStaff({ leads: { read: true, create: true } });
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await logIn(page, staff.email, staff.password);
    await setUpTwoStep(page);

    await page.goto("/admin/crm");
    await expect(page.getByRole("heading", { name: "Leads" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sync log" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Logs" })).toHaveCount(0);

    await page.goto("/admin/logs?tab=meta-sync");
    await page.waitForURL(/\/admin\/forbidden/);
    await page.goto("/admin/crm/sync-log");
    await page.waitForURL(/\/admin\/forbidden/);
  } finally {
    await context.close();
  }
});
