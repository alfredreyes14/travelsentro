import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { TwoStepSetup } from "@/components/admin/two-step-login";
import { getAuthState, TWO_STEP_VERIFY_PATH } from "@/lib/auth/dal";

export const metadata: Metadata = {
  title: "Set Up Two-Step Login | TravelSentro Admin",
};

// The name the authenticator app shows for this account. Staging and
// production are separate Supabase projects with separate codes, so they
// need different names on the phone. Only the production deployment gets the
// plain name; previews, staging and local dev (which use the staging
// project) are labelled "Staging".
const ISSUER =
  process.env.VERCEL_ENV === "production" ? "TravelSentro Admin" : "TravelSentro Admin (Staging)";

// Outside app/admin/(dashboard)/: its layout requires a two-step (aal2)
// session, which is what this page creates.
export default async function TwoStepSetupPage() {
  const { aal, hasAuthenticator } = await getAuthState();
  if (aal === "aal2") redirect("/admin");
  if (hasAuthenticator) redirect(TWO_STEP_VERIFY_PATH);

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 font-heading text-[28px] leading-[1.2] font-semibold">
          Set Up Two-Step Login
        </h1>
        <TwoStepSetup issuer={ISSUER} />
      </div>
    </main>
  );
}
