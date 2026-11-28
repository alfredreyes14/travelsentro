import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { UsersTable } from "@/components/admin/users-table";
import { PageHeader } from "@/components/admin/page-header";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Users | TravelSentro Admin",
};

export default async function UsersPage() {
  // AUTH-05 — a Staff member navigating here directly (bypassing D-13's
  // hidden nav link) is rejected here, independent of the nav hiding.
  const caller = await requireAdminOrRedirect();

  const supabase = await createClient();
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) {
    // Surfaced server-side only — the page still renders (empty list)
    // rather than crashing the whole route on a transient DB error.
    logError("Failed to load accounts", error);
  }

  // Which accounts have an authenticator app set up. Factors live in
  // Supabase Auth, not the profiles table, so they're read with the service
  // key (this page is admin-only, checked above). One call per account:
  // Supabase's list-all-users call doesn't include factors.
  const authAdmin = createServiceClient().auth.admin;
  const twoStepOn: Record<string, boolean> = {};
  await Promise.all(
    (profiles ?? []).map(async (profile) => {
      const { data, error: factorsError } = await authAdmin.mfa.listFactors({
        userId: profile.id,
      });
      if (factorsError) {
        console.error("Failed to load two-step login status", {
          userId: profile.id,
          code: factorsError.code,
        });
      }
      twoStepOn[profile.id] = (data?.factors ?? []).some(
        (factor) => factor.factor_type === "totp" && factor.status === "verified"
      );
    })
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Users"
        description="Manage Admin and Staff accounts and their permissions."
      />

      <UsersTable profiles={profiles ?? []} twoStepOn={twoStepOn} currentUserId={caller.id} />
    </div>
  );
}
