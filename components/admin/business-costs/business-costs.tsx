"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";

import { deleteBusinessCost, saveBusinessCost } from "@/actions/business-costs";
import {
  BUSINESS_COSTS_PATH,
  businessCostSchema,
  type BusinessCostRow,
  type BusinessCostValues,
} from "@/lib/business-costs/schema";
import { costTotal } from "@/lib/soa/costs";
import { formatPeso } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { numberFieldValue } from "@/components/admin/number-field-value";

function CostForm({
  cost,
  year,
  today,
  onSaved,
}: {
  cost: BusinessCostRow | null;
  year: number;
  today: string;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<BusinessCostValues>({
    resolver: zodResolver(businessCostSchema),
    defaultValues: cost
      ? { description: cost.description, costDate: cost.costDate, amount: cost.amount }
      : { description: "", costDate: today, amount: undefined as unknown as number },
  });

  async function onSubmit(values: BusinessCostValues) {
    setIsSaving(true);
    try {
      const result = await saveBusinessCost(values, cost?.id);
      if (result.ok) {
        toast.success(cost ? "Cost saved." : "Cost added.");
        onSaved();
        // Show the year it was saved in, so it never seems to vanish.
        const savedYear = Number(values.costDate.slice(0, 4));
        if (savedYear !== year) router.push(`${BUSINESS_COSTS_PATH}?year=${savedYear}`);
        else router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the cost. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <FormLabel>What was it for?</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="Office rent" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="costDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Date</FormLabel>
                <FormControl>
                  <Input {...field} type="date" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="amount"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Amount (₱)</FormLabel>
                <FormControl>
                  <Input
                    name={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={numberFieldValue(form.getValues(field.name))}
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
        <Button type="submit" size="lg" disabled={isSaving} className="self-end">
          {isSaving ? "Saving..." : cost ? "Save" : "Add cost"}
        </Button>
      </form>
    </Form>
  );
}

/** Neighbouring costs of the same month; `costs` is sorted by date. */
function byMonth(costs: BusinessCostRow[]) {
  const months: Array<{ key: string; costs: BusinessCostRow[] }> = [];
  for (const cost of costs) {
    const key = cost.costDate.slice(0, 7);
    if (months.at(-1)?.key !== key) months.push({ key, costs: [] });
    months[months.length - 1].costs.push(cost);
  }
  return months;
}

export function BusinessCosts({
  costs,
  year,
  today,
}: {
  costs: BusinessCostRow[];
  year: number;
  /** YYYY-MM-DD in Manila; the date a new cost starts with. */
  today: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<BusinessCostRow | null | "new">(null);
  const [pendingDelete, setPendingDelete] = useState<BusinessCostRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteBusinessCost(pendingDelete.id);
      if (result.ok) {
        toast.success("Cost deleted.");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong deleting the cost. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          Total for {year}:{" "}
          <span className="font-semibold tabular-nums">{formatPeso(costTotal(costs))}</span>
        </p>
        <Button size="lg" onClick={() => setEditing("new")}>
          Add cost
        </Button>
      </div>

      {costs.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">No costs entered for {year}.</Card>
      ) : (
        byMonth(costs).map((month) => (
          <section key={month.key} aria-labelledby={`month-${month.key}`}>
            <Card className="gap-0 p-0">
              <div className="flex items-baseline justify-between gap-4 border-b p-4 sm:px-6">
                <h2 id={`month-${month.key}`} className="font-heading font-semibold">
                  {format(parseISO(`${month.key}-01`), "MMMM yyyy")}
                </h2>
                <span className="font-semibold tabular-nums">
                  {formatPeso(costTotal(month.costs))}
                </span>
              </div>
              <ul className="flex flex-col divide-y divide-border">
                {month.costs.map((cost) => (
                  <li key={cost.id} className="flex flex-wrap items-center gap-3 p-4 sm:px-6">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium break-words">{cost.description}</span>
                      <span className="text-sm text-muted-foreground">
                        {format(parseISO(cost.costDate), "MMM d, yyyy")}
                      </span>
                    </div>
                    <span className="tabular-nums">{formatPeso(cost.amount)}</span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Edit ${cost.description}`}
                        onClick={() => setEditing(cost)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${cost.description}`}
                        onClick={() => setPendingDelete(cost)}
                      >
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add cost" : "Edit cost"}</DialogTitle>
            <DialogDescription>
              The full amount is taken off profit on this date. Supplier costs of a booking go on
              its SOA instead.
            </DialogDescription>
          </DialogHeader>
          {editing !== null ? (
            <CostForm
              cost={editing === "new" ? null : editing}
              year={year}
              today={today}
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
            <AlertDialogTitle>Delete {pendingDelete?.description}?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete
                ? `${formatPeso(pendingDelete.amount)} on ${format(parseISO(pendingDelete.costDate), "MMM d, yyyy")} will no longer be taken off profit. This can't be undone.`
                : ""}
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
