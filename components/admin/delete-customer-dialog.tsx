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
import { Checkbox } from "@/components/ui/checkbox";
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
}: {
  contactId: string;
  contactName: string;
  /** Quotes and statements linked to this customer. */
  quotes: number;
  statements: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleteQuotes, setDeleteQuotes] = useState(false);
  const [deleteStatements, setDeleteStatements] = useState(false);
  const [isPending, startTransition] = useTransition();

  const confirmed = typed.trim().toLowerCase() === contactName.trim().toLowerCase();

  function reset(next: boolean) {
    if (isPending) return;
    setOpen(next);
    if (!next) {
      setTyped("");
      setDeleteQuotes(false);
      setDeleteStatements(false);
    }
  }

  function handleDelete() {
    startTransition(async () => {
      try {
        const result = await deleteCustomer({ contactId, deleteQuotes, deleteStatements });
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
              Use this when a customer asks to be forgotten. It can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="flex flex-col gap-4 text-sm">
            <div className="flex flex-col gap-1">
              <p className="font-semibold">Deleted now</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                <li>Their details, inquiries and notes</li>
                <li>Every email and SMS sent to them, and follow-ups</li>
                <li>Uploaded documents (contracts and other files)</li>
                <li>Their Messenger chat link in this system</li>
              </ul>
            </div>

            {quotes > 0 || statements > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="font-semibold">Kept unless you tick them</p>
                <p className="text-muted-foreground">
                  Quotes and statements are your sales and payment records. Kept ones are unlinked
                  but still show the name typed on them.
                </p>
                {quotes > 0 ? (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={deleteQuotes}
                      onCheckedChange={(checked) => setDeleteQuotes(checked === true)}
                      disabled={isPending}
                    />
                    Also delete {plural(quotes, "quote", "quotes")}
                  </label>
                ) : null}
                {statements > 0 ? (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={deleteStatements}
                      onCheckedChange={(checked) => setDeleteStatements(checked === true)}
                      disabled={isPending}
                    />
                    Also delete {plural(statements, "statement (SOA)", "statements (SOA)")}
                  </label>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <p className="font-semibold">Not touched by this</p>
              <p className="text-muted-foreground">
                Their Facebook chat and lead form answers stay in Meta Business Suite; delete those
                there too. A new inquiry from them later adds them back as a new lead.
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
