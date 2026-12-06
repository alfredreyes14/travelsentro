"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { deleteCustomer } from "@/actions/privacy";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const ERROR_MESSAGE = "Something went wrong deleting this customer. Please try again.";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * "Delete this customer" -- for a customer who asks to be forgotten (Data
 * Privacy Act). Admins only. Typing the name confirms, since it can't be
 * undone.
 */
export function DeleteCustomerDialog({
  contactId,
  contactName,
  quotes,
  statements,
  keptSales,
}: {
  contactId: string;
  contactName: string;
  /** Quotes and not-confirmed statements linked to this customer. */
  quotes: number;
  statements: number;
  /** Confirmed statements: kept as sales records, without their name. */
  keptSales: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [isPending, startTransition] = useTransition();

  const confirmed = typed.trim().toLowerCase() === contactName.trim().toLowerCase();

  function reset(next: boolean) {
    if (isPending) return;
    setOpen(next);
    if (!next) setTyped("");
  }

  function handleDelete() {
    startTransition(async () => {
      try {
        const result = await deleteCustomer(contactId);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success("Customer deleted.");
        setOpen(false);
        router.replace("/admin/crm");
        router.refresh();
      } catch {
        toast.error(ERROR_MESSAGE);
      }
    });
  }

  return (
    <>
      <Button variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
        <Trash2Icon className="size-4" />
        Delete customer
      </Button>

      <AlertDialog open={open} onOpenChange={reset}>
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {contactName} for good?</AlertDialogTitle>
            <AlertDialogDescription>
              For a customer who asks to be forgotten. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="flex flex-col gap-4 text-sm">
            <div className="flex flex-col gap-1">
              <p className="font-semibold">Everything about them is deleted</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                <li>Their details, inquiries and notes</li>
                <li>Every email, SMS and follow-up sent to them</li>
                <li>Uploaded documents</li>
                {quotes > 0 ? <li>{plural(quotes, "quote", "quotes")}</li> : null}
                {statements > 0 ? (
                  <li>
                    {plural(statements, "statement (SOA)", "statements (SOA)")}: their name and
                    details are removed, and the statement is kept as a deleted record so its
                    number stays on file
                  </li>
                ) : null}
                <li>Their Messenger chat link in this system</li>
              </ul>
            </div>

            {keptSales > 0 ? (
              <div className="flex flex-col gap-1" data-testid="sales-kept">
                <p className="font-semibold">Kept without their name</p>
                <p className="text-muted-foreground">
                  {plural(keptSales, "sales SOA", "sales SOAs")} (confirmed, including later
                  cancelled, or with a receipt) stay as sales records
                  for accounting and tax: amounts, dates and payments only. Their name, contact
                  details, remarks, receipt reference numbers and notes, attached file and email
                  history are removed.
                </p>
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <p className="font-semibold">Not deleted</p>
              <p className="text-muted-foreground">
                Their Facebook chat stays in Meta Business Suite. Delete it there too.
              </p>
            </div>

            <label className="flex flex-col gap-1">
              <span>
                Type <span className="font-semibold">{contactName}</span> to confirm
              </span>
              <Input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                disabled={isPending}
                aria-label="Customer name"
                autoComplete="off"
              />
            </label>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={!confirmed || isPending} onClick={handleDelete}>
              {isPending ? "Deleting..." : "Delete customer"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
