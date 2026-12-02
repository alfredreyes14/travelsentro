"use client";

import { useState } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";

import { deleteReceipt } from "@/actions/receipts";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/components/admin/soa/soa-form-schema";
import { formatPeso } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import { useCan } from "@/components/admin/permissions-provider";
import { RestoreButton } from "@/components/admin/soa/deleted-notice";

export type ReceiptListItem = {
  id: string;
  receiptNo: string;
  date: string;
  amount: number;
  method: PaymentMethod | "";
  purpose: string;
  statement: { id: string; soaNo: string; billToName: string };
  /** Soft-deleted: shown only under the Deleted filter. */
  deletedAt: string | null;
  deletedByName: string | null;
};

export function ReceiptsTable({ receipts }: { receipts: ReceiptListItem[] }) {
  const canDelete = useCan("soa", "delete");
  const [pendingDelete, setPendingDelete] = useState<ReceiptListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const live = receipts.filter((r) => !r.deletedAt);
  const deleted = receipts.filter((r) => r.deletedAt);
  const shown = showDeleted ? deleted : live;

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteReceipt(pendingDelete.id);
      if (result.ok) {
        toast.success(`Receipt ${pendingDelete.receiptNo} deleted. It can be restored from Deleted.`);
      }
      else toast.error(result.error);
    } catch {
      toast.error("Something went wrong deleting that receipt. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  if (receipts.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
        No receipts yet. Record a downpayment or partial payment with{" "}
        <span className="font-medium">New Receipt</span>.
      </p>
    );
  }

  return (
    <>
      {deleted.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {[
            [false, `Active (${live.length})`],
            [true, `Deleted (${deleted.length})`],
          ].map(([value, label]) => (
            <Button
              key={String(value)}
              type="button"
              size="sm"
              variant={showDeleted === value ? "default" : "outline"}
              aria-pressed={showDeleted === value}
              onClick={() => setShowDeleted(value as boolean)}
            >
              {label as string}
            </Button>
          ))}
        </div>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Receipt no.</TableHead>
            <TableHead>Date received</TableHead>
            <TableHead>Received from</TableHead>
            <TableHead>SOA</TableHead>
            <TableHead>Method / for</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((receipt) => (
            <TableRow key={receipt.id}>
              <TableCell>
                <div className="flex flex-col gap-1">
                  <Link href={`/admin/receipts/${receipt.id}`} className="font-mono hover:underline">
                    {receipt.receiptNo}
                  </Link>
                  {receipt.deletedAt ? (
                    <span className="text-xs text-destructive">
                      Deleted {format(parseISO(receipt.deletedAt), "MMM d, yyyy")}
                      {receipt.deletedByName ? ` by ${receipt.deletedByName}` : ""}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>{format(parseISO(receipt.date), "MMM d, yyyy")}</TableCell>
              <TableCell className="font-medium">{receipt.statement.billToName}</TableCell>
              <TableCell>
                <Link
                  href={`/admin/soa/${receipt.statement.id}`}
                  className="font-mono text-primary underline-offset-4 hover:underline"
                >
                  {receipt.statement.soaNo}
                </Link>
              </TableCell>
              <TableCell className="text-sm">
                {[receipt.method ? PAYMENT_METHOD_LABELS[receipt.method] : "", receipt.purpose]
                  .filter(Boolean)
                  .join(" · ") || <span className="text-muted-foreground">—</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatPeso(receipt.amount)}</TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <a href={`/admin/receipts/${receipt.id}/pdf`} target="_blank" rel="noopener" />
                    }
                  >
                    View
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={<a href={`/admin/receipts/${receipt.id}/pdf?download=1`} download />}
                  >
                    Download
                  </Button>
                  {receipt.deletedAt ? (
                    <RestoreButton
                      kind="receipt"
                      id={receipt.id}
                      label={`Receipt ${receipt.receiptNo}`}
                    />
                  ) : canDelete ? (
                    <Button variant="destructive" size="sm" onClick={() => setPendingDelete(receipt)}>
                      Delete
                    </Button>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && !isDeleting && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete receipt {pendingDelete?.receiptNo}?</AlertDialogTitle>
            <AlertDialogDescription>
              The payment of {pendingDelete ? formatPeso(pendingDelete.amount) : ""} stops counting
              on {pendingDelete?.statement.soaNo}, so its balance goes up by that amount. The
              receipt is moved to Deleted: kept on record with its number, and it can be
              restored. Receipts already sent or downloaded are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={isDeleting} onClick={confirmDelete}>
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
