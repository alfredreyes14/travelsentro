"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { deleteFee, saveFee } from "@/actions/fees";
import {
  FEE_TYPES,
  FEE_TYPE_LABELS,
  feeFormSchema,
  type FeeFormValues,
  type FeeRow,
} from "@/lib/fees/fee-schema";
import { feeRateLabel } from "@/lib/soa/totals";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

const TYPE_ITEMS = FEE_TYPES.map((value) => ({ value, label: FEE_TYPE_LABELS[value] }));

function FeeForm({ fee, onSaved }: { fee: FeeRow | null; onSaved: () => void }) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<FeeFormValues>({
    resolver: zodResolver(feeFormSchema),
    defaultValues: fee
      ? {
          name: fee.name,
          type: fee.type,
          value: fee.value,
          isActive: fee.isActive,
          defaultOn: fee.defaultOn,
        }
      : {
          name: "",
          type: "fixed",
          value: undefined as unknown as number,
          isActive: true,
          defaultOn: false,
        },
  });
  const type = useWatch({ control: form.control, name: "type" });
  const isPercent = type === "percent";

  async function onSubmit(values: FeeFormValues) {
    setIsSaving(true);
    try {
      const result = await saveFee(values, fee?.id);
      if (result.ok) {
        toast.success(fee ? "Fee saved." : "Fee added.");
        onSaved();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the fee. Please try again.");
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
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="Service fee" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>How it&apos;s charged</FormLabel>
                <Select items={TYPE_ITEMS} value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {TYPE_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="value"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{isPercent ? "Rate" : "Amount"}</FormLabel>
                <FormControl>
                  <Input
                    name={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    type="number"
                    inputMode="decimal"
                    step={isPercent ? "0.001" : "0.01"}
                    min={0}
                    {...(isPercent ? { suffix: "%" } : { prefix: "₱" })}
                    value={
                      typeof field.value === "number" && Number.isFinite(field.value)
                        ? field.value
                        : ""
                    }
                    onChange={(event) =>
                      field.onChange(
                        event.target.value === "" ? undefined : event.target.valueAsNumber
                      )
                    }
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <FormField
          control={form.control}
          name="isActive"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <FormLabel>Available on SOAs</FormLabel>
                <FormDescription>
                  Turn off to stop offering it. SOAs that already have it keep it.
                </FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="defaultOn"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <FormLabel>Ticked on new SOAs</FormLabel>
                <FormDescription>
                  New SOAs start with this fee added. Staff can still untick it.
                </FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        {fee ? (
          <p className="text-sm text-muted-foreground">
            Changing the fee doesn&apos;t change saved SOAs. They keep the fee as it was when it
            was added; staff can untick and tick it again on an SOA to use the new amount.
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={isSaving} className="self-end">
          {isSaving ? "Saving..." : fee ? "Save" : "Add fee"}
        </Button>
      </form>
    </Form>
  );
}

export function FeeSettings({ fees }: { fees: FeeRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<FeeRow | null | "new">(null);
  const [pendingDelete, setPendingDelete] = useState<FeeRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteFee(pendingDelete.id);
      if (result.ok) {
        toast.success(`${pendingDelete.name} deleted.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong deleting the fee. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <>
      <Card className="gap-0 p-0">
        {fees.length === 0 ? (
          <p className="p-8 text-center text-muted-foreground">No fees yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {fees.map((fee) => (
              <li key={fee.id} className="flex flex-wrap items-center gap-3 p-4 sm:px-6">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {fee.name}
                    {fee.isActive ? null : <Badge variant="outline">Off</Badge>}
                    {fee.isActive && fee.defaultOn ? (
                      <Badge variant="secondary">Ticked on new SOAs</Badge>
                    ) : null}
                  </span>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {feeRateLabel(fee)}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(fee)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingDelete(fee)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Button size="lg" className="self-start" onClick={() => setEditing("new")}>
        Add fee
      </Button>

      <Card className="gap-2 p-5 text-sm text-muted-foreground sm:p-6">
        <p className="font-medium text-foreground">How fees work on SOAs</p>
        <p>
          A ticked fee prints on the SOA as its own line. Fees are added after taxes and are
          not taxed: total = subtotal − discounts + taxes + fees.
        </p>
        <p>
          A per-pax fee is multiplied by the number of pax entered under Booking details. A
          percentage fee is worked out on the amount after discounts.
        </p>
        <p>On the sales dashboard, fees count as sales.</p>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add fee" : "Edit fee"}</DialogTitle>
            <DialogDescription>
              A fixed amount per SOA, a fixed amount per pax, or a percentage.
            </DialogDescription>
          </DialogHeader>
          {editing !== null ? (
            <FeeForm fee={editing === "new" ? null : editing} onSaved={() => setEditing(null)} />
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
              It won&apos;t be offered on SOAs any more. SOAs that already have it keep it as
              saved. To stop offering it for now, turn off &ldquo;Available on SOAs&rdquo;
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
