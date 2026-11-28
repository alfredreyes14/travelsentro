import { expect, test, type Page } from "@playwright/test";

import { createStaff, db, logIn } from "./helpers";

async function accountState(id: string) {
  const { data: profile } = await db().from("profiles").select("is_active").eq("id", id).single();
  const { data: auth } = await db().auth.admin.getUserById(id);
  const bannedUntil = auth.user?.banned_until;
  return {
    isActive: profile?.is_active,
    banned: !!bannedUntil && new Date(bannedUntil) > new Date(),
  };
}

async function openRowMenu(page: Page, email: string) {
  const row = page.getByRole("row").filter({ hasText: email });
  // A click before hydration does nothing, so retry until the menu opens.
  await expect(async () => {
    await row.getByRole("button", { name: "Open actions" }).click();
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return row;
}

async function deactivate(page: Page, email: string) {
  await openRowMenu(page, email);
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Account deactivated.")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: email })).toContainText("Inactive");
}

test("admin deactivates, reactivates and deactivates an account again", async ({ page, browser }) => {
  const staff = await createStaff({ leads: { read: true } });
  const staffContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const staffPage = await staffContext.newPage();

  try {
    await page.goto("/admin/users");

    // --- Deactivate: login is blocked and the menu offers Reactivate --------
    await deactivate(page, staff.email);
    expect(await accountState(staff.id)).toEqual({ isActive: false, banned: true });

    await logIn(staffPage, staff.email, staff.password);
    await expect(staffPage.getByText("Incorrect email or password. Please try again.")).toBeVisible();

    await openRowMenu(page, staff.email);
    await expect(page.getByRole("menuitem", { name: "Deactivate" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Reactivate" }).click();
    await expect(page.getByText("Account reactivated.")).toBeVisible();

    // --- Reactivate: active again, can log in, Deactivate is back ------------
    const row = page.getByRole("row").filter({ hasText: staff.email });
    await expect(row).toContainText("Active");
    await expect(row).not.toContainText("Inactive");
    expect(await accountState(staff.id)).toEqual({ isActive: true, banned: false });

    await logIn(staffPage, staff.email, staff.password);
    await staffPage.waitForURL(/\/admin\/mfa\/setup$/);

    // --- Deactivate again works ---------------------------------------------
    await deactivate(page, staff.email);
    expect(await accountState(staff.id)).toEqual({ isActive: false, banned: true });
  } finally {
    await staffContext.close();
    await db().auth.admin.deleteUser(staff.id);
  }
});
