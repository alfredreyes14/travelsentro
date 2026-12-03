"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";

import { saveUsdRate } from "@/actions/currency";
import {
  usdRateFormSchema,
  usdToPhp,
  type UsdRate,
  type UsdRateFormValues,
} from "@/lib/currency/usd-rate";
import { formatPeso } from "@/lib/soa/totals";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

export function UsdRateForm({ rate }: { rate: UsdRate | null }) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<UsdRateFormValues>({
    resolver: zodResolver(usdRateFormSchema),
    defaultValues: { phpRate: rate?.phpRate ?? (undefined as unknown as number) },
  });

  async function onSubmit(values: UsdRateFormValues) {
    setIsSaving(true);
    try {
      const result = await saveUsdRate(values);
      if (result.ok) {
        toast.success("USD rate saved.");
        form.reset(values);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the rate. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <Card className="p-5 sm:p-6">
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex flex-col gap-4 sm:max-w-sm"
            noValidate
          >
            <FormField
              control={form.control}
              name="phpRate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>1 USD equals</FormLabel>
                  <FormControl>
                    <Input
                      name={field.name}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      type="number"
                      inputMode="decimal"
                      step="0.0001"
                      min={0}
                      prefix="₱"
                      placeholder="58.00"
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
                  <FormDescription>
                    {rate
                      ? `Last changed ${format(parseISO(rate.updatedAt), "MMM d, yyyy h:mm a")}.`
                      : "Not set yet. Until it is, USD poster prices are left blank for you to fill in."}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" size="lg" disabled={isSaving} className="self-start">
              {isSaving ? "Saving..." : "Save rate"}
            </Button>
          </form>
        </Form>
      </Card>

      <Card className="gap-2 p-5 text-sm text-muted-foreground sm:p-6">
        <p className="font-medium text-foreground">How it&apos;s used</p>
        <p>
          When &ldquo;Import from poster&rdquo; reads a poster priced in US dollars (on a
          package, quote or SOA), each price is multiplied by this rate and rounded, so the form
          is filled in pesos. The import tells you the rate it used.
        </p>
        {rate ? (
          <p>
            Example: a USD 100 poster price becomes {formatPeso(usdToPhp(100, rate.phpRate))}.
          </p>
        ) : null}
        <p>
          Changing the rate doesn&apos;t change anything already saved. Update it whenever the
          rate you quote customers moves.
        </p>
      </Card>
    </>
  );
}
