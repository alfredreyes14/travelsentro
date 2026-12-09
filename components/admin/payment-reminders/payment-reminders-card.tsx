"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { setPaymentRemindersPaused } from "@/actions/payment-reminders";
import { useCan } from "@/components/admin/permissions-provider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

import { SendReminderButton } from "./send-reminder-button";

/**
 * Payment reminders on the SOA page: the automatic-reminder switch for
 * this SOA, and "Send reminder" while something is owed.
 */
export function PaymentRemindersCard({
  soaId,
  soaNo,
  paused,
  isConfirmed,
  nextDueLabel,
}: {
  soaId: string;
  soaNo: string;
  paused: boolean;
  isConfirmed: boolean;
  /** "Dec 12, 2026"; null when nothing is owed or no due date is set. */
  nextDueLabel: string | null;
}) {
  const router = useRouter();
  const canUpdate = useCan("soa", "update");
  const [busy, setBusy] = useState(false);

  async function toggle(on: boolean) {
    setBusy(true);
    try {
      const result = await setPaymentRemindersPaused(soaId, !on);
      if (result.ok) {
        toast.success(on ? "Automatic reminders are on." : "Automatic reminders are paused.");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const status = !nextDueLabel
    ? "Nothing is due, so no reminders are sent."
    : !isConfirmed
      ? `Next payment due ${nextDueLabel}. Automatic reminders start once the booking is confirmed.`
      : paused
        ? `Next payment due ${nextDueLabel}. Automatic reminders are paused.`
        : `Next payment due ${nextDueLabel}. Reminders go out 3 days before, on the day, and 3 days after.`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payment reminders</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground" data-testid="payment-reminder-status">
          {status}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2">
            <Switch
              checked={!paused}
              onCheckedChange={(checked) => toggle(checked)}
              disabled={!canUpdate || busy}
              aria-label="Automatic reminders"
            />
            Automatic reminders
          </label>
          {canUpdate && nextDueLabel ? (
            <SendReminderButton soaId={soaId} soaNo={soaNo} size="sm" />
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
