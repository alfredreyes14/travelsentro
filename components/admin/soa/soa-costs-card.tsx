"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { saveSoaCosts } from "@/actions/soa";
import {
  computeProfit,
  costTotal,
  costsFormSchema,
  type CostsFormValues,
} from "@/lib/soa/costs";
import { formatPeso } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useCan } from "@/components/admin/permissions-provider";

const BLANK = undefined as unknown as number;

function Row({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${className ?? ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Supplier costs and profit for one SOA. Only shown to Admins and staff
 * with the Costs & Profit permission; the database hides the numbers from
 * everyone else. Sales are counted without taxes.
 */
export function SoaCostsCard({
  statementId,
  defaultValues,
  saleTotal,
  saleTax,
}: {
  statementId: string;
  defaultValues: CostsFormValues;
  /** The SOA's saved total and tax. */
  saleTotal: number;
  saleTax: number;
}) {
  const router = useRouter();
  const canEdit = useCan("costs", "update");
  const [isSaving, setIsSaving] = useState(false);

  const form = useForm<CostsFormValues>({
    resolver: zodResolver(costsFormSchema),
    defaultValues,
  });
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const watched = useWatch({ control: form.control, name: "lines" }) ?? [];
  const cost = costTotal(watched);
  const { netSales, profit, margin } = computeProfit({
    total: saleTotal,
    tax: saleTax,
    cost,
  });
  const hasCosts = watched.length > 0;

  async function onSubmit(values: CostsFormValues) {
    setIsSaving(true);
    try {
      const result = await saveSoaCosts(statementId, values);
      if (result.ok) {
        toast.success("Costs saved.");
        form.reset(values);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the costs. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card className="gap-4 p-5 sm:p-8">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-[20px] leading-[1.2] font-semibold">Costs &amp; profit</h2>
        <p className="text-sm text-muted-foreground">
          What this booking cost you (hotels, flights, transport, suppliers). One line for a lump
          sum is fine. Only Admins and staff with the Costs &amp; Profit permission see this.
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-3" noValidate>
          <fieldset disabled={!canEdit} className="contents">
            {lines.fields.map((field, index) => (
              <div
                key={field.id}
                className="grid grid-cols-2 items-end gap-3 rounded-lg border border-input bg-muted/30 p-3 sm:grid-cols-[1fr_1fr_160px_auto]"
              >
                <FormField
                  control={form.control}
                  name={`lines.${index}.description`}
                  render={({ field }) => (
                    <FormItem className="col-span-2 sm:col-span-1">
                      <FormLabel>Cost</FormLabel>
                      <FormControl>
                        <Input {...field} type="text" placeholder="Hotel, 2 nights" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lines.${index}.supplier`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Supplier (optional)</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value ?? ""} type="text" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lines.${index}.amount`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Amount</FormLabel>
                      <FormControl>
                        <Input
                          name={field.name}
                          ref={field.ref}
                          onBlur={field.onBlur}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min={0}
                          prefix="₱"
                          placeholder="0.00"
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove cost ${index + 1}`}
                  onClick={() => lines.remove(index)}
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  lines.append({
                    description: lines.fields.length === 0 ? "Total cost" : "",
                    supplier: "",
                    amount: BLANK,
                  })
                }
              >
                Add cost
              </Button>
            </div>
          </fieldset>

          <div className="mt-2 flex flex-col gap-1.5 text-sm">
            <Row label="SOA total" value={formatPeso(saleTotal)} />
            {saleTax > 0 ? <Row label="Less: taxes" value={formatPeso(-saleTax)} /> : null}
            <Row
              label="Net sales"
              value={formatPeso(netSales)}
              className="border-t pt-1.5 font-medium"
            />
            <Row label="Less: costs" value={hasCosts ? formatPeso(-cost) : "Not entered"} />
            <Row
              label={hasCosts ? `Profit${margin !== null ? ` (${margin}% margin)` : ""}` : "Profit"}
              value={hasCosts ? formatPeso(profit) : "—"}
              className={`mt-1 rounded-lg px-3 py-2 text-base font-semibold ${
                hasCosts && profit < 0
                  ? "bg-destructive/10 text-destructive"
                  : "bg-primary text-primary-foreground"
              }`}
            />
            {!hasCosts ? (
              <p className="text-muted-foreground">
                Without costs, this sale is left out of the dashboard&apos;s profit figures.
              </p>
            ) : null}
            <p className="text-muted-foreground">
              Profit uses the saved SOA total. Save the statement first if you changed it.
            </p>
          </div>

          {canEdit && form.formState.isDirty ? (
            <Button type="submit" size="lg" disabled={isSaving} className="self-end">
              {isSaving ? "Saving..." : "Save costs"}
            </Button>
          ) : null}
        </form>
      </Form>
    </Card>
  );
}
