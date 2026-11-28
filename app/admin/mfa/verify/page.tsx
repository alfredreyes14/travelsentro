import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { TwoStepVerify } from "@/components/admin/two-step-login";
import { getAuthState, TWO_STEP_SETUP_PATH } from "@/lib/auth/dal";

export const metadata: Metadata = {
  title: "Enter Your Code | TravelSentro Admin",
};

// Outside app/admin/(dashboard)/: its layout requires a two-step (aal2)
// session, which is what this page creates.
export default async function TwoStepVerifyPage() {
  const { aal, hasAuthenticator } = await getAuthState();
  if (aal === "aal2") redirect("/admin");
  if (!hasAuthenticator) redirect(TWO_STEP_SETUP_PATH);

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 font-heading text-[28px] leading-[1.2] font-semibold">
          Enter Your Code
        </h1>
        <TwoStepVerify />
      </div>
    </main>
  );
}
