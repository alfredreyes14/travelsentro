"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { toast } from "sonner";

import {
  deletePaymentOption,
  reorderPaymentOptions,
  savePaymentOption,
} from "@/actions/payment-options";
import {
  paymentOptionFormSchema,
  type PaymentOptionFormValues,
  type PaymentOptionRow,
} from "@/lib/payment-options/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

const SAVE_ERROR = "Something went wrong saving the payment option. Please try again.";

function PaymentOptionForm({
  option,
  onSaved,
}: {
  option: PaymentOptionRow | null;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<PaymentOptionFormValues>({
    resolver: zodResolver(paymentOptionFormSchema),
    defaultValues: option
      ? {
          name: option.name,
          accountName: option.accountName ?? "",
          accountNumber: option.accountNumber ?? "",
          details: option.details ?? "",
          isActive: option.isActive,
        }
      : { name: "", accountName: "", accountNumber: "", details: "", isActive: true },
  });

  async function onSubmit(values: PaymentOptionFormValues) {
    setIsSaving(true);
    try {
      const result = await savePaymentOption(values, option?.id);
      if (result.ok) {
        toast.success(option ? "Payment option saved." : "Payment option added.");
        onSaved();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error(SAVE_ERROR);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Bank / e-wallet</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="BDO, GCash, Maya..." />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="accountName"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Account name (optional)</FormLabel>
              <FormControl>
                <Input {...field} value={field.value ?? ""} type="text" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="accountNumber"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Account / mobile number (optional)</FormLabel>
              <FormControl>
                <Input {...field} value={field.value ?? ""} type="text" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="details"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Other details (optional)</FormLabel>
              <FormControl>
                <Textarea
                  {...field}
                  value={field.value ?? ""}
                  rows={3}
                  placeholder="Branch, account type, or instructions such as 'Send proof of payment on Messenger.'"
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="isActive"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <FormLabel>Print on SOAs</FormLabel>
                <FormDescription>Turn off to stop printing it without deleting it.</FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        <Button type="submit" size="lg" disabled={isSaving} className="self-end">
          {isSaving ? "Saving..." : option ? "Save" : "Add payment option"}
        </Button>
      </form>
    </Form>
  );
}

export function PaymentOptionSettings({ options }: { options: PaymentOptionRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<PaymentOptionRow | null | "new">(null);
  const [pendingDelete, setPendingDelete] = useState<PaymentOptionRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isMoving, setIsMoving] = useState(false);

  async function move(index: number, by: -1 | 1) {
    const ids = options.map((o) => o.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setIsMoving(true);
    try {
      const result = await reorderPaymentOptions(ids);
      if (result.ok) router.refresh();
      else toast.error(result.error);
    } catch {
      toast.error("Something went wrong saving the order. Please try again.");
    } finally {
      setIsMoving(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deletePaymentOption(pendingDelete.id);
      if (result.ok) {
        toast.success(`${pendingDelete.name} deleted.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong deleting the payment option. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <>
      <Card className="gap-0 p-0">
        {options.length === 0 ? (
          <p className="p-8 text-center text-muted-foreground">No payment options yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {options.map((option, index) => (
              <li key={option.id} className="flex flex-wrap items-center gap-3 p-4 sm:px-6">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {option.name}
                    {option.isActive ? null : <Badge variant="outline">Off</Badge>}
                  </span>
                  {option.accountName || option.accountNumber ? (
                    <span className="text-sm text-muted-foreground">
                      {[option.accountName, option.accountNumber].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                  {option.details ? (
                    <span className="whitespace-pre-line text-sm text-muted-foreground">
                      {option.details}
                    </span>
                  ) : null}
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Move ${option.name} up`}
                    disabled={isMoving || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Move ${option.name} down`}
                    disabled={isMoving || index === options.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon className="size-4" />
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditing(option)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingDelete(option)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Button size="lg" className="self-start" onClick={() => setEditing("new")}>
        Add payment option
      </Button>

      <Card className="gap-2 p-5 text-sm text-muted-foreground sm:p-6">
        <p className="font-medium text-foreground">How payment options print</p>
        <p>
          Every option that&apos;s on prints in a &ldquo;Payment options&rdquo; box on the SOA, in
          the order shown here. It prints only while the SOA still has a balance.
        </p>
        <p>
          SOAs always print the current list, so a change here shows on every SOA viewed,
          downloaded or emailed from now on — including older ones.
        </p>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing === "new" ? "Add payment option" : "Edit payment option"}
            </DialogTitle>
            <DialogDescription>Where customers can send their payment.</DialogDescription>
          </DialogHeader>
          {editing !== null ? (
            <PaymentOptionForm
              option={editing === "new" ? null : editing}
              onSaved={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && !isDeleting && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It won&apos;t print on any SOA any more, including SOAs already sent if they are
              downloaded again. To stop printing it for now, turn off &ldquo;Print on SOAs&rdquo;
              instead.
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
