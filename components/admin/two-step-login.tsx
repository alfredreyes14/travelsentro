"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { logout } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

/**
 * Two-step login screens (TOTP via Supabase Auth MFA).
 *
 * These talk to Supabase Auth from the browser on purpose: Supabase rejects
 * a code unless the challenge and the verify come from the same IP address,
 * and Vercel's servers don't guarantee that between two requests. The
 * browser client updates the session cookies, so after a correct code the
 * server sees an aal2 session (lib/auth/dal.ts).
 */

const WRONG_CODE =
  "That code didn't match. Use the newest code in your authenticator app, and check your phone's time is set automatically.";
const GENERIC_ERROR = "Something went wrong. Please try again.";

function CodeField({
  code,
  onChange,
  disabled,
}: {
  code: string;
  onChange: (code: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="two-step-code">6-digit code</Label>
      <Input
        id="two-step-code"
        value={code}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        placeholder="123456"
        className="h-11 text-center font-mono text-lg tracking-[0.4em]"
        disabled={disabled}
        autoFocus
      />
    </div>
  );
}

function SignOutLink() {
  return (
    <button
      type="button"
      onClick={() => logout()}
      className="self-start text-sm text-muted-foreground transition-colors hover:text-primary"
    >
      Sign out
    </button>
  );
}

/** Groups the base32 secret in fours so it's easier to type by hand. */
function formatSecret(secret: string) {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

type Enrollment = { factorId: string; qrCode: string; secret: string };

export function TwoStepSetup({ issuer }: { issuer: string }) {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const supabase = createClient();
      // A setup that was started but never finished leaves an unverified
      // factor behind; clear it so this one can be created.
      const { data: factors } = await supabase.auth.mfa.listFactors();
      for (const factor of factors?.all ?? []) {
        if (factor.status !== "verified") {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Authenticator app",
        issuer,
      });
      if (error || !data) {
        toast.error(GENERIC_ERROR);
        return;
      }
      setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    } catch {
      toast.error(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!enrollment || code.length !== 6) return;
    setBusy(true);
    try {
      const { error } = await createClient().auth.mfa.challengeAndVerify({
        factorId: enrollment.factorId,
        code,
      });
      if (error) {
        toast.error(error.code === "mfa_verification_failed" ? WRONG_CODE : GENERIC_ERROR);
        setCode("");
        return;
      }
      toast.success("Two-step login is on.");
      router.replace("/admin");
      router.refresh();
    } catch {
      toast.error(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  if (!enrollment) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-base leading-[1.5] text-muted-foreground">
          Every TravelSentro admin and staff account now needs a 6-digit code from an
          authenticator app on your phone, as well as your password. This keeps customer
          details safe even if a password is stolen.
        </p>
        <p className="text-base leading-[1.5] text-muted-foreground">
          Install Google Authenticator, Microsoft Authenticator or a similar app first. It
          takes about two minutes.
        </p>
        <Button size="lg" onClick={start} disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          Set up two-step login
        </Button>
        <SignOutLink />
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="flex flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-base leading-[1.5] text-muted-foreground">
        <li>Open your authenticator app and add a new account.</li>
        <li>Scan this QR code, or type the setup key below.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element -- an SVG data URI from Supabase, not a remote image */}
      <img
        src={enrollment.qrCode}
        alt="QR code for your authenticator app"
        width={192}
        height={192}
        className="size-48 self-center rounded-md bg-white p-2"
      />
      <div className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">Setup key</span>
        <code
          data-testid="totp-secret"
          data-secret={enrollment.secret}
          className="rounded-md bg-muted px-3 py-2 font-mono text-sm break-all select-all"
        >
          {formatSecret(enrollment.secret)}
        </code>
      </div>
      <CodeField code={code} onChange={setCode} disabled={busy} />
      <Button type="submit" size="lg" disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Turn on two-step login
      </Button>
      <SignOutLink />
    </form>
  );
}

export function TwoStepVerify() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
      const factor = factors?.totp.find((f) => f.status === "verified");
      if (listError || !factor) {
        toast.error(GENERIC_ERROR);
        return;
      }
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (error) {
        toast.error(error.code === "mfa_verification_failed" ? WRONG_CODE : GENERIC_ERROR);
        setCode("");
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      toast.error(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-4">
      <p className="text-base leading-[1.5] text-muted-foreground">
        Open your authenticator app and enter the 6-digit code for TravelSentro Admin.
      </p>
      <CodeField code={code} onChange={setCode} disabled={busy} />
      <Button type="submit" size="lg" disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Continue
      </Button>
      <p className="text-sm leading-[1.5] text-muted-foreground">
        Lost your phone or changed it? Ask an admin to reset your two-step login from the
        Users page, then sign in again to set it up on your new phone.
      </p>
      <SignOutLink />
    </form>
  );
}
