import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser } from "@playwright/test";

import { E2E_ENV } from "./env";
import {
  createStaff,
  db,
  enterTwoStepCode,
  freshTotpCode,
  logIn,
  removeTwoStep,
  seedLead,
  setUpTwoStep,
} from "./helpers";

/**
 * Two-step login (TOTP) is required for every admin and staff account:
 * lib/auth/dal.ts sends password-only sessions to set it up or enter the
 * code, and RLS (20261128140000_require_two_step_login) gives them no data.
 */

function userClient() {
  return createClient(E2E_ENV.NEXT_PUBLIC_SUPABASE_URL, E2E_ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
}

async function freshPage(browser: Browser) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  return { context, page: await context.newPage() };
}

test("a password alone gets no data until two-step login is set up", async ({ browser }) => {
  const lead = await seedLead();
  const staff = await createStaff({ leads: { read: true } });
  const { context, page } = await freshPage(browser);
  try {
    // Straight to the API with the password only: RLS returns nothing.
    const api = userClient();
    const { error: signInError } = await api.auth.signInWithPassword({
      email: staff.email,
      password: staff.password,
    });
    expect(signInError).toBeNull();
    const { data: before } = await api.from("contacts").select("id").eq("id", lead.id);
    expect(before).toEqual([]);

    // In the app: sent to set up two-step login, and kept there.
    await logIn(page, staff.email, staff.password);
    await page.waitForURL(/\/admin\/mfa\/setup$/);
    await page.goto("/admin/crm");
    await expect(page).toHaveURL(/\/admin\/mfa\/setup$/);
    await page.goto("/admin/mfa/verify");
    await expect(page).toHaveURL(/\/admin\/mfa\/setup$/);

    // A wrong code is refused.
    await page.getByRole("button", { name: "Set up two-step login" }).click();
    await page.getByLabel("6-digit code").fill("000000");
    await page.getByRole("button", { name: "Turn on two-step login" }).click();
    await expect(page.getByText("That code didn't match.")).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/mfa\/setup$/);

    // Starting over replaces the unfinished setup; the right code lets them in.
    await page.reload();
    const secret = await setUpTwoStep(page);
    await expect(page).toHaveURL(/\/admin\/crm$/);
    await expect(page.getByRole("heading", { name: "Leads" })).toBeVisible();

    // Finishing setup signed out the account's other sessions, the API one
    // included. A new password-only session still sees nothing...
    const { error: againError } = await api.auth.signInWithPassword({
      email: staff.email,
      password: staff.password,
    });
    expect(againError).toBeNull();
    const { data: stillBlocked } = await api.from("contacts").select("id").eq("id", lead.id);
    expect(stillBlocked).toEqual([]);

    // ...and the authenticator code turns it into a two-step one, which sees the lead.
    const { data: factors } = await api.auth.mfa.listFactors();
    const factor = factors?.totp.find((f) => f.status === "verified");
    expect(factor).toBeTruthy();
    const { error: verifyError } = await api.auth.mfa.challengeAndVerify({
      factorId: factor!.id,
      code: await freshTotpCode(secret),
    });
    expect(verifyError).toBeNull();
    const { data: after } = await api.from("contacts").select("id").eq("id", lead.id);
    expect(after).toEqual([{ id: lead.id }]);
  } finally {
    await context.close();
    await db().auth.admin.deleteUser(staff.id);
  }
});

test("signing in again asks for the code, and an admin can reset it", async ({ page, browser }) => {
  const staff = await createStaff({ leads: { read: true } });
  const first = await freshPage(browser);
  let secret = "";
  try {
    await logIn(first.page, staff.email, staff.password);
    secret = await setUpTwoStep(first.page);
  } finally {
    await first.context.close();
  }

  const again = await freshPage(browser);
  try {
    // Next sign-in: the code screen, not setup. A wrong code is refused.
    await logIn(again.page, staff.email, staff.password);
    await again.page.waitForURL(/\/admin\/mfa\/verify$/);
    await again.page.goto("/admin/crm");
    await expect(again.page).toHaveURL(/\/admin\/mfa\/verify$/);
    await again.page.getByLabel("6-digit code").fill("000000");
    await again.page.getByRole("button", { name: "Continue" }).click();
    await expect(again.page.getByText("That code didn't match.")).toBeVisible();
    await enterTwoStepCode(again.page, secret);
    await expect(again.page).toHaveURL(/\/admin\/crm$/);
  } finally {
    await again.context.close();
  }

  try {
    // The admin resets it from the Users page (e.g. the staff member lost their phone).
    await page.goto("/admin/users");
    const row = page.getByRole("row").filter({ hasText: staff.email });
    await expect(row).toContainText("2-step on");
    await row.getByRole("button", { name: "Open actions" }).click();
    await page.getByRole("menuitem", { name: "Reset two-step login" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reset" }).click();
    await expect(page.getByText("Two-step login reset.")).toBeVisible();
    await expect(row).toContainText("2-step not set up");
    const { data } = await db().auth.admin.mfa.listFactors({ userId: staff.id });
    expect(data?.factors).toEqual([]);

    // An admin can't reset their own from the page.
    const ownRow = page.getByRole("row").filter({ hasText: "e2e-admin@example.com" });
    await ownRow.getByRole("button", { name: "Open actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Reset two-step login" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Their next sign-in sets it up again.
    const afterReset = await freshPage(browser);
    try {
      await logIn(afterReset.page, staff.email, staff.password);
      await afterReset.page.waitForURL(/\/admin\/mfa\/setup$/);
    } finally {
      await afterReset.context.close();
    }
  } finally {
    await removeTwoStep(staff.id).catch(() => {});
    await db().auth.admin.deleteUser(staff.id);
  }
});
