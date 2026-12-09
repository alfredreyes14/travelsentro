"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { createReceipt, updateReceipt } from "@/actions/receipts";
import {
  emptyReceiptValues,
  receiptFormSchema,
  type ReceiptFormValues,
} from "./receipt-form-schema";
import { ReceiptSendDialog } from "./receipt-send-dialog";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/components/admin/soa/soa-form-schema";
import { SoaSection, StopSubmit } from "@/components/admin/soa/soa-shared";
import type { ReceiptSoaOption } from "@/lib/receipts/receipt-options";
import { sameCustomer } from "@/lib/receipts/same-customer";
import { SOA_STATUS_LABELS } from "@/lib/soa/status";
import { formatPeso, sumCents } from "@/lib/soa/totals";
import { FormActionBar } from "@/components/admin/form-action-bar";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Combobox,
  ComboboxInputGroup,
  ComboboxInput,
  ComboboxClear,
  ComboboxTrigger,
  ComboboxPortal,
  ComboboxPositioner,
  ComboboxPopup,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "@/components/ui/combobox";
import { useCan } from "@/components/admin/permissions-provider";
import { numberFieldValue } from "@/components/admin/number-field-value";
import { formatSoaNo } from "@/lib/soa/soa-number";
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";

const METHOD_ITEMS = [
  { value: "none", label: "Not recorded" },
  ...PAYMENT_METHODS.map((method) => ({ value: method, label: PAYMENT_METHOD_LABELS[method] })),
];

function soaLabel(soa: ReceiptSoaOption): string {
  const number = soa.originalNo ? `${formatSoaNo(soa.soaNo)} (${soa.originalNo})` : formatSoaNo(soa.soaNo);
  const status = soa.status === "issued" ? "" : ` · ${SOA_STATUS_LABELS[soa.status]}`;
  return `${number} · ${soa.billToName}${status}`;
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong
          ? "flex items-baseline justify-between rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground"
          : "flex items-baseline justify-between px-3 text-sm"
      }
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Saved state of an existing AR. */
export type SavedReceipt = {
  id: string;
  receiptNo: string;
  statementId: string;
  amount: number;
  year: string;
};

/**
 * Create (no saved) or edit an Acknowledgement Receipt. Every AR is for one
 * SOA; changing the SOA here moves the payment to that SOA.
 */
export function ReceiptForm({
  saved,
  defaultValues,
  statements,
  readOnly = false,
}: {
  saved?: SavedReceipt;
  defaultValues?: ReceiptFormValues;
  statements: ReceiptSoaOption[];
  /** A deleted receipt: shown, not changed or emailed (restore it first). */
  readOnly?: boolean;
}) {
  const canSave = useCan("soa", saved ? "update" : "create") && !readOnly;
  const canEmail = useCan("soa", "update") && !readOnly;
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendOpen, setIsSendOpen] = useState(false);

  const form = useForm<ReceiptFormValues>({
    resolver: zodResolver(receiptFormSchema),
    defaultValues: defaultValues ?? emptyReceiptValues(),
  });
  const isDirty = form.formState.isDirty;

  const [statementId, amount] = useWatch({
    control: form.control,
    name: ["statementId", "amount"],
  });
  const selected = statements.find((s) => s.id === statementId) ?? null;
  // A saved AR can only move to another SOA for the same customer.
  const savedSoa = saved ? statements.find((s) => s.id === saved.statementId) : undefined;
  const choices = savedSoa
    ? statements.filter((s) => s.id === savedSoa.id || sameCustomer(savedSoa, s))
    : statements;

  // What the SOA has from its other ARs: the saved amount of this AR only
  // counts there while it's still on the same SOA.
  // A deleted receipt counts nowhere.
  const savedHere =
    !readOnly && saved && selected && saved.statementId === selected.id ? saved.amount : 0;
  const otherPaid = selected ? sumCents([selected.paid, -savedHere]) / 100 : 0;
  const thisAmount = Number.isFinite(amount) ? amount : 0;
  const balanceAfter = selected ? sumCents([selected.total, -otherPaid, -thisAmount]) / 100 : 0;

  async function onSubmit(values: ReceiptFormValues) {
    setIsSubmitting(true);
    try {
      if (saved) {
        const result = await updateReceipt(saved.id, values);
        if (result.ok) {
          toast.success(`${formatReceiptNo(saved.receiptNo)} saved.`);
          form.reset(values);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      } else {
        const result = await createReceipt(values);
        if (result.ok && result.id) {
          toast.success(`${formatReceiptNo(result.receiptNo)} created.`);
          // Stay disabled while navigating so a second click can't create a duplicate.
          router.push(`/admin/receipts/${result.id}`);
          return;
        } else if (!result.ok) {
          toast.error(result.error);
        }
      }
    } catch {
      toast.error(GENERIC_ERROR_MESSAGE);
    }
    setIsSubmitting(false);
  }

  const pdfHref = saved ? `/admin/receipts/${saved.id}/pdf` : "";

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit, () =>
          toast.error("Please fix the highlighted fields before saving.")
        )}
        className="flex flex-col gap-6"
        noValidate
      >
        <fieldset disabled={!canSave} className="contents">
          <SoaSection
            title="For statement (SOA)"
            description="Every receipt is a payment towards one SOA. It is counted as paid on that SOA and lowers its balance."
          >
            <FormField
              control={form.control}
              name="statementId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>SOA</FormLabel>
                  <Combobox
                    items={choices}
                    value={selected}
                    onValueChange={(soa: ReceiptSoaOption | null) =>
                      field.onChange(soa?.id ?? "")
                    }
                    itemToStringLabel={soaLabel}
                  >
                    <ComboboxInputGroup>
                      <ComboboxInput placeholder="Search by SOA no. or name..." />
                      {selected ? <ComboboxClear /> : <ComboboxTrigger />}
                    </ComboboxInputGroup>
                    <ComboboxPortal>
                      <ComboboxPositioner>
                        <ComboboxPopup>
                          <ComboboxEmpty>No statements found.</ComboboxEmpty>
                          <ComboboxList>
                            {(soa: ReceiptSoaOption) => (
                              <ComboboxItem key={soa.id} value={soa}>
                                {soaLabel(soa)}
                              </ComboboxItem>
                            )}
                          </ComboboxList>
                        </ComboboxPopup>
                      </ComboboxPositioner>
                    </ComboboxPortal>
                  </Combobox>
                  {saved && selected && selected.id !== saved.statementId ? (
                    <FormDescription>
                      Saving moves this payment to {formatSoaNo(selected.soaNo)}.
                    </FormDescription>
                  ) : saved && !readOnly ? (
                    <FormDescription>
                      {savedSoa?.contactId
                        ? "It can only move to another SOA for the same customer."
                        : "Its SOA isn't linked to a customer, so it can't move to another SOA. Link the SOA to a customer first."}
                    </FormDescription>
                  ) : null}
                  <FormMessage />
                </FormItem>
              )}
            />

            {selected && readOnly ? (
              <Link
                href={`/admin/soa/${selected.id}`}
                className="self-start text-sm text-primary underline-offset-4 hover:underline"
              >
                Open {formatSoaNo(selected.soaNo)}
              </Link>
            ) : selected ? (
              <div className="flex flex-col gap-2">
                <SummaryRow label={`${formatSoaNo(selected.soaNo)} total amount`} value={formatPeso(selected.total)} />
                <SummaryRow
                  label="Paid on other receipts"
                  value={formatPeso(otherPaid === 0 ? 0 : -otherPaid)}
                />
                <SummaryRow label="This receipt" value={formatPeso(thisAmount === 0 ? 0 : -thisAmount)} />
                <SummaryRow
                  strong
                  label={balanceAfter < 0 ? "Credit balance after" : "Balance due after"}
                  value={formatPeso(Math.abs(balanceAfter))}
                />
                <Link
                  href={`/admin/soa/${selected.id}`}
                  className="self-start px-3 text-sm text-primary underline-offset-4 hover:underline"
                >
                  Open {formatSoaNo(selected.soaNo)}
                </Link>
              </div>
            ) : null}
          </SoaSection>

          <SoaSection title="Payment received">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="receiptDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date received</FormLabel>
                    <FormControl>
                      <Input {...field} type="date" />
                    </FormControl>
                    {saved ? (
                      <FormDescription>
                        Must stay in {saved.year} (the receipt no. is for that year).
                      </FormDescription>
                    ) : (
                      <FormDescription>The year starts the receipt no.</FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Amount</FormLabel>
                    <FormControl>
                      <Input
                        name={field.name}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        value={numberFieldValue(form.getValues(field.name))}
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min={0}
                        prefix="₱"
                        placeholder="0.00"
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
              <FormField
                control={form.control}
                name="method"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Method</FormLabel>
                    <Select
                      items={METHOD_ITEMS}
                      value={field.value || "none"}
                      onValueChange={(value) =>
                        field.onChange(!value || value === "none" ? "" : value)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {METHOD_ITEMS.map((item) => (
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
                name="reference"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Reference (optional)</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        type="text"
                        placeholder="GCash ref. no., bank ref."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="purpose"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>For (optional)</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      type="text"
                      maxLength={200}
                      placeholder="e.g. Downpayment – Boracay 3D2N"
                    />
                  </FormControl>
                  <FormDescription>Printed on the receipt.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SoaSection>
        </fieldset>

        <FormActionBar className="flex-wrap">
          {saved ? (
            isDirty ? (
              <span className="mr-auto text-sm text-muted-foreground">
                Save to view, download or email
              </span>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="lg"
                  nativeButton={false}
                  render={<a href={pdfHref} target="_blank" rel="noopener" />}
                >
                  View
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  nativeButton={false}
                  render={<a href={`${pdfHref}?download=1`} download />}
                >
                  Download
                </Button>
                {canEmail && selected ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => setIsSendOpen(true)}
                  >
                    Email
                  </Button>
                ) : null}
              </>
            )
          ) : null}
          {canSave ? (
            <Button type="submit" size="lg" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : saved ? "Save Changes" : "Create Receipt"}
            </Button>
          ) : null}
        </FormActionBar>

        {saved && selected ? (
          <StopSubmit>
            <ReceiptSendDialog
              open={isSendOpen}
              onOpenChange={setIsSendOpen}
              receiptId={saved.id}
              defaults={{
                receiptNo: saved.receiptNo,
                amount: saved.amount,
                billToName: selected.billToName,
                contactEmail: selected.contactEmail,
              }}
            />
          </StopSubmit>
        ) : null}
      </form>
    </Form>
  );
}
