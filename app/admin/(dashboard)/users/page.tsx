import type { Metadata } from "next";

import { requireAdminOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { UsersTable } from "@/components/admin/users-table";
import { PageHeader } from "@/components/admin/page-header";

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
    console.error("Failed to load accounts:", error.message);
  }

  // Which accounts have an authenticator app set up. Factors live in
  // Supabase Auth, not the profiles table, so this reads them with the
  // service key (this page is admin-only, checked above).
  const twoStepOn: Record<string, boolean> = {};
  const { data: authUsers, error: authUsersError } = await createServiceClient()
    .auth.admin.listUsers({ perPage: 1000 });
  if (authUsersError) {
    console.error("Failed to load two-step login status:", authUsersError.code);
  }
  for (const user of authUsers?.users ?? []) {
    twoStepOn[user.id] = (user.factors ?? []).some(
      (factor) => factor.factor_type === "totp" && factor.status === "verified"
    );
  }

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
