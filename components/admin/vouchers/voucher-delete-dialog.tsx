"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { deleteVoucher, getVoucherIssueReasons } from "@/actions/vouchers";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { VOUCHER_ISSUE_REASON_LABELS, type VoucherIssueReason } from "@/lib/vouchers/status";

const GENERIC_ERROR_MESSAGE = "Something went wrong deleting that voucher. Please try again.";

export type VoucherDeleteTarget = { id: string; voucherNo: string; title: string };

/**
 * Confirms permanently deleting a voucher. If it has been issued, says so
 * and why before it can be deleted.
 */
export function VoucherDeleteDialog({
  voucher,
  onClose,
}: {
  voucher: VoucherDeleteTarget | null;
  onClose: () => void;
}) {
  return (
    <AlertDialog open={voucher !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        {voucher ? <DeleteBody key={voucher.id} voucher={voucher} onClose={onClose} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteBody({ voucher, onClose }: { voucher: VoucherDeleteTarget; onClose: () => void }) {
  const router = useRouter();
  /** null until checked: Delete stays off so the warning can't be missed. */
  const [reasons, setReasons] = useState<VoucherIssueReason[] | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    getVoucherIssueReasons(voucher.id)
      .then((result) => {
        if (!isCurrent) return;
        if (result.ok) setReasons(result.reasons);
        else setCheckError(result.error);
      })
      .catch(() => isCurrent && setCheckError(GENERIC_ERROR_MESSAGE));
    return () => {
      isCurrent = false;
    };
  }, [voucher.id]);

  const isIssued = reasons !== null && reasons.length > 0;

  async function confirmDelete() {
    setIsDeleting(true);
    try {
      const result = await deleteVoucher(voucher.id, isIssued);
      if (result.ok) {
        toast.success(`Voucher ${voucher.voucherNo} deleted.`);
        onClose();
        router.refresh();
        return;
      }
      toast.error(result.error);
      // Issued since the dialog opened: show the warning now.
      if (result.reasons) setReasons(result.reasons);
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {isIssued
            ? `Voucher ${voucher.voucherNo} has been issued`
            : `Delete voucher ${voucher.voucherNo}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          &quot;{voucher.title}&quot; and its email history will be permanently deleted. This
          can&apos;t be undone.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {checkError ? (
        <p className="text-sm text-destructive">{checkError}</p>
      ) : reasons === null ? (
        <p className="text-sm text-muted-foreground">Checking whether it has been issued...</p>
      ) : isIssued ? (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
        >
          <ul className="list-disc pl-4">
            {reasons.map((reason) => (
              <li key={reason}>{VOUCHER_ISSUE_REASON_LABELS[reason]}</li>
            ))}
          </ul>
          <p>
            The customer may still have it, and you won&apos;t be able to look it up here. To keep
            the record, archive it instead.
          </p>
        </div>
      ) : null}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
        <AlertDialogAction
          variant="destructive"
          disabled={isDeleting || reasons === null}
          onClick={confirmDelete}
        >
          {isDeleting ? "Deleting..." : isIssued ? "Delete issued voucher" : "Delete"}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}
