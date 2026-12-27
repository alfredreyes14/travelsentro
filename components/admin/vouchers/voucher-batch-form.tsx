"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { generateVouchers } from "@/actions/vouchers";
import {
  MAX_VOUCHER_BATCH,
  voucherBatchSchema,
  type VoucherBatchValues,
} from "./voucher-form-schema";
import type { VoucherPartnerOption, VoucherTemplateOption } from "./voucher-form";
import { VOUCHER_TYPES, VOUCHER_TYPE_LABELS } from "@/lib/vouchers/status";
import { numberFieldValue } from "@/components/admin/number-field-value";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

const TYPE_ITEMS = VOUCHER_TYPES.map((value) => ({ value, label: VOUCHER_TYPE_LABELS[value] }));
const IN_HOUSE_VALUE = "";

type Generated = { batchId: string; count: number; firstNo: string; lastNo: string };

/**
 * A print run: many new, unassigned vouchers on one design, numbered in
 * order, downloadable as one PDF (one voucher per page).
 */
export function VoucherBatchForm({
  partners,
  templates,
  onDone,
}: {
  partners: VoucherPartnerOption[];
  templates: VoucherTemplateOption[];
  onDone: () => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [generated, setGenerated] = useState<Generated | null>(null);
  const activeTemplates = templates.filter((t) => !t.isArchived);
  const templateItems = activeTemplates.map((t) => ({ value: t.id, label: t.name }));
  const partnerItems = [
    { value: IN_HOUSE_VALUE, label: "In-house (TravelSentro)" },
    ...partners.map((p) => ({ value: p.id, label: p.name })),
  ];

  const form = useForm<VoucherBatchValues>({
    resolver: zodResolver(voucherBatchSchema),
    defaultValues: {
      count: 10,
      type: "physical",
      partnerId: IN_HOUSE_VALUE,
      title: "",
      valueLabel: "",
      templateId: activeTemplates[0]?.id ?? "",
      expiresAt: "",
    },
  });

  async function onSubmit(values: VoucherBatchValues) {
    setIsSubmitting(true);
    try {
      const result = await generateVouchers(values);
      if (result.ok && result.batchId) {
        setGenerated({
          batchId: result.batchId,
          count: result.count ?? values.count,
          firstNo: result.firstNo ?? "",
          lastNo: result.lastNo ?? "",
        });
      } else {
        toast.error(result.ok ? "Something went wrong. Please try again." : result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (generated) {
    const href = `/admin/vouchers/batches/${generated.batchId}/pdf`;
    return (
      <div className="flex flex-col gap-4">
        <p data-testid="voucher-batch-result">
          Made {generated.count} {generated.count === 1 ? "voucher" : "vouchers"}:{" "}
          <span className="font-medium">
            {generated.count === 1 ? generated.firstNo : `${generated.firstNo} to ${generated.lastNo}`}
          </span>
          .
        </p>
        <p className="text-sm text-muted-foreground">
          Each voucher&apos;s front, then its back, at the design&apos;s printed size. You can download this print run
          again from any of its vouchers.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" render={<a href={href} target="_blank" rel="noreferrer" />}>
            Open PDF
          </Button>
          <Button variant="outline" render={<a href={`${href}?download=1`} download />}>
            Download PDF
          </Button>
          <Button onClick={onDone}>Done</Button>
        </div>
      </div>
    );
  }

  if (activeTemplates.length === 0) {
    return (
      <p className="text-muted-foreground">
        Add a voucher design first (Designs tab), then come back to generate vouchers on it.
      </p>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="count"
            render={({ field }) => (
              <FormItem>
                <FormLabel>How many</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type="number"
                    min={1}
                    max={MAX_VOUCHER_BATCH}
                    step={1}
                    value={numberFieldValue(form.getValues(field.name))}
                    onChange={(event) =>
                      field.onChange(event.target.value === "" ? undefined : event.target.valueAsNumber)
                    }
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Type</FormLabel>
                <Select items={TYPE_ITEMS} value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a type" />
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
        </div>

        <FormField
          control={form.control}
          name="templateId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Design</FormLabel>
              <Select items={templateItems} value={field.value} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Pick a design" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {templateItems.map((item) => (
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
          name="title"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Title</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="10% off any tour" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="valueLabel"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Value</FormLabel>
              <FormControl>
                <Input {...field} type="text" placeholder="₱500 off, Free breakfast, etc." />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="partnerId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Partner</FormLabel>
                <Select items={partnerItems} value={field.value || IN_HOUSE_VALUE} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="In-house (TravelSentro)" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {partnerItems.map((item) => (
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
            name="expiresAt"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Expires (optional)</FormLabel>
                <FormControl>
                  <Input {...field} type="date" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <p className="text-sm text-muted-foreground">
          Vouchers are numbered in order (e.g. 26-100001, 26-100002, ...) and start unassigned.
        </p>

        <Button type="submit" size="lg" disabled={isSubmitting} className="self-end">
          {isSubmitting ? "Generating..." : "Generate"}
        </Button>
      </form>
    </Form>
  );
}
