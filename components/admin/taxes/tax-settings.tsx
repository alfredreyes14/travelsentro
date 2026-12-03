"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { deleteTax, saveTax } from "@/actions/taxes";
import { taxFormSchema, type TaxFormValues, type TaxRow } from "@/lib/taxes/tax-schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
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

function TaxForm({
  tax,
  onSaved,
}: {
  tax: TaxRow | null;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<TaxFormValues>({
    resolver: zodResolver(taxFormSchema),
    defaultValues: tax
      ? { name: tax.name, rate: tax.rate, isActive: tax.isActive, defaultOn: tax.defaultOn }
      : { name: "", rate: undefined as unknown as number, isActive: true, defaultOn: false },
  });

  async function onSubmit(values: TaxFormValues) {
    setIsSaving(true);
    try {
      const result = await saveTax(values, tax?.id);
      if (result.ok) {
        toast.success(tax ? "Tax saved." : "Tax added.");
        onSaved();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the tax. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-[1fr_140px] gap-3">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input {...field} type="text" placeholder="VAT" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="rate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Rate</FormLabel>
                <FormControl>
                  <Input
                    name={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    type="number"
                    inputMode="decimal"
                    step="0.001"
                    min={0}
                    suffix="%"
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
                  New SOAs start with this tax added. Staff can still untick it.
                </FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        {tax ? (
          <p className="text-sm text-muted-foreground">
            Changing the rate doesn&apos;t change saved SOAs. They keep the rate they were saved
            with; staff can untick and tick the tax again on an SOA to use the new rate.
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={isSaving} className="self-end">
          {isSaving ? "Saving..." : tax ? "Save" : "Add tax"}
        </Button>
      </form>
    </Form>
  );
}

export function TaxSettings({ taxes }: { taxes: TaxRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<TaxRow | null | "new">(null);
  const [pendingDelete, setPendingDelete] = useState<TaxRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteTax(pendingDelete.id);
      if (result.ok) {
        toast.success(`${pendingDelete.name} deleted.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong deleting the tax. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <>
      <Card className="gap-0 p-0">
        {taxes.length === 0 ? (
          <p className="p-8 text-center text-muted-foreground">No taxes yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {taxes.map((tax) => (
              <li key={tax.id} className="flex flex-wrap items-center gap-3 p-4 sm:px-6">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {tax.name}
                    <span className="tabular-nums text-muted-foreground">{tax.rate}%</span>
                    {tax.isActive ? null : <Badge variant="outline">Off</Badge>}
                    {tax.isActive && tax.defaultOn ? (
                      <Badge variant="secondary">Ticked on new SOAs</Badge>
                    ) : null}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(tax)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingDelete(tax)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Button size="lg" className="self-start" onClick={() => setEditing("new")}>
        Add tax
      </Button>

      <Card className="gap-2 p-5 text-sm text-muted-foreground sm:p-6">
        <p className="font-medium text-foreground">How taxes work on SOAs</p>
        <p>
          A ticked tax is worked out on the amount after discounts and added on top: total =
          subtotal − discounts + taxes (+ any fees). Each tax shows as its own line on the SOA.
        </p>
        <p>
          On the sales dashboard, sales are shown without taxes (taxes are owed to the
          government), and the taxes collected are shown on their own line.
        </p>
        <p>
          Taxes the client deducts from what they pay (such as withholding tax on corporate
          clients) aren&apos;t handled here yet.
        </p>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add tax" : "Edit tax"}</DialogTitle>
            <DialogDescription>Rates are a percentage of the amount after discounts.</DialogDescription>
          </DialogHeader>
          {editing !== null ? (
            <TaxForm tax={editing === "new" ? null : editing} onSaved={() => setEditing(null)} />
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
