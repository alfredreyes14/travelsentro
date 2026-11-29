"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { setSoaStatus } from "@/actions/soa";
import { SOA_STATUS_LABELS, type SoaStatus } from "@/lib/soa/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCan } from "@/components/admin/permissions-provider";

export const STATUS_BADGE: Record<SoaStatus, "default" | "secondary" | "outline" | "destructive"> = {
  issued: "outline",
  confirmed: "default",
  cancelled: "destructive",
};

/**
 * Whether this SOA is a sale. Only Confirmed SOAs count on the sales
 * dashboard; Issued ones are waiting on the client.
 */
export function SoaStatusCard({
  soaId,
  status,
  confirmedLabel,
  cancelledLabel,
  cancelReason,
}: {
  soaId: string;
  status: SoaStatus;
  /** "Nov 3, 2026 · Ana" -- when and by whom; null if never. */
  confirmedLabel: string | null;
  cancelledLabel: string | null;
  cancelReason: string | null;
}) {
  const router = useRouter();
  const canUpdate = useCan("soa", "update");
  const [busy, setBusy] = useState(false);
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [reason, setReason] = useState("");

  async function change(next: SoaStatus, why?: string) {
    setBusy(true);
    try {
      const result = await setSoaStatus(soaId, next, why);
      if (result.ok) {
        toast.success(
          next === "confirmed"
            ? "Booking confirmed. It now counts as a sale."
            : next === "cancelled"
              ? "Statement cancelled."
              : "Statement set back to Issued."
        );
        setIsCancelOpen(false);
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

  const description =
    status === "confirmed"
      ? `Counts as a sale.${confirmedLabel ? ` Confirmed ${confirmedLabel}.` : ""}`
      : status === "cancelled"
        ? `Not counted as a sale.${cancelledLabel ? ` Cancelled ${cancelledLabel}.` : ""}${cancelReason ? ` Reason: ${cancelReason}` : ""}`
        : "Waiting on the client. Confirm it once the client commits to the booking — only confirmed statements count as sales.";

  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:p-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="font-heading text-[18px] font-semibold">Status</span>
          <Badge variant={STATUS_BADGE[status]}>{SOA_STATUS_LABELS[status]}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {canUpdate ? (
        <div className="flex flex-wrap gap-2">
          {status !== "confirmed" ? (
            <Button type="button" disabled={busy} onClick={() => change("confirmed")}>
              Confirm booking
            </Button>
          ) : null}
          {status !== "cancelled" ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setIsCancelOpen(true)}
            >
              Cancel
            </Button>
          ) : null}
          {status !== "issued" ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => change("issued")}>
              Set back to Issued
            </Button>
          ) : null}
        </div>
      ) : null}

      <Dialog open={isCancelOpen} onOpenChange={setIsCancelOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel this statement?</DialogTitle>
            <DialogDescription>
              It stops counting as a sale. Payments on it stay recorded and show separately on
              the dashboard. You can set it back later.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Reason (optional), e.g. client backed out"
            aria-label="Reason for cancelling"
          />
          <DialogFooter>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => change("cancelled", reason)}
            >
              {busy ? "Cancelling..." : "Cancel statement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
