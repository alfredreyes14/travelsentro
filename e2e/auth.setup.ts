import { expect, test as setup } from "@playwright/test";

import { ADMIN, db, logIn, removeTwoStep, setUpTwoStep } from "./helpers";

/**
 * Creates the test admin (if needed) and logs in once for every test,
 * setting up two-step login on the way, as every account must.
 */
setup("log in as admin", async ({ page }) => {
  const supabase = db();
  const { data: created, error } = await supabase.auth.admin.createUser({
    email: ADMIN.email,
    password: ADMIN.password,
    email_confirm: true,
  });
  let userId = created.user?.id;
  if (error) {
    const { data: list } = await supabase.auth.admin.listUsers();
    userId = list.users.find((u) => u.email === ADMIN.email)?.id;
  }
  expect(userId, "test admin user").toBeTruthy();

  const { error: profileError } = await supabase
    .from("profiles")
    .update({ role: "admin", is_active: true, name: "E2E Admin" })
    .eq("id", userId!);
  expect(profileError).toBeNull();

  // A fresh authenticator each run (matters when reusing a local database).
  await removeTwoStep(userId!);

  await logIn(page, ADMIN.email, ADMIN.password);
  await setUpTwoStep(page);
  await page.waitForURL(/\/admin\/(?!login|mfa)/);
  await page.context().storageState({ path: "e2e/.auth/admin.json" });
});
