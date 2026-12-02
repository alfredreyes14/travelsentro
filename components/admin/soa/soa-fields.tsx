"use client";

import {
  useFieldArray,
  useFormContext,
  useWatch,
  type ControllerRenderProps,
} from "react-hook-form";
import { format, parseISO } from "date-fns";
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from "lucide-react";

import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  SOA_LINE_KINDS,
  SOA_LINE_KIND_LABELS,
  newPaymentId,
  type SoaFormValues,
  type SoaLineItem,
  type SoaLineKind,
  type SoaPayment,
  type SoaTax,
} from "./soa-form-schema";
import type { RequestRemove } from "@/components/admin/itinerary-fields/remove-confirmation";
import {
  applyPaymentsToInstallments,
  computeNextDueDate,
  computeSoaTotals,
  discountLabel,
  formatPeso,
  sumCents,
  taxLabel,
  type InstallmentStatus,
} from "@/lib/soa/totals";
import type { SoaTaxOption, SoaVoucherOption } from "@/lib/soa/soa-options";
import { Checkbox } from "@/components/ui/checkbox";
import { isBlankSoaLineItem, type SoaPosterLineItem } from "@/lib/soa/poster-mapping";
import { SoaPosterImportButton } from "./soa-poster-import-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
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

/** New rows start with blank number inputs rather than a "0" to delete. */
export const BLANK_NUMBER = undefined as unknown as number;

/** Props for a money/quantity <Input>: "" while blank, a number otherwise. */
function numberInputProps(
  field: Pick<ControllerRenderProps, "name" | "ref" | "onBlur" | "onChange" | "value">
) {
  const value: unknown = field.value;
  return {
    name: field.name,
    ref: field.ref,
    onBlur: field.onBlur,
    value: typeof value === "number" && Number.isFinite(value) ? value : "",
    type: "number" as const,
    inputMode: "decimal" as const,
    step: "0.01",
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      field.onChange(
        event.target.value === "" ? undefined : event.target.valueAsNumber
      ),
  };
}

function useLiveTotals() {
  const { control } = useFormContext<SoaFormValues>();
  const [lineItems, discounts, payments, taxes, serviceCharge] = useWatch({
    control,
    name: ["lineItems", "discounts", "payments", "taxes", "serviceCharge"],
  });
  return computeSoaTotals({
    lineItems: lineItems ?? [],
    discounts: discounts ?? [],
    payments: payments ?? [],
    taxes: taxes ?? [],
    serviceCharge,
  });
}

function RowHeader({
  title,
  onRemove,
  removeLabel,
}: {
  title: string;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="font-heading text-[16px] leading-[1.2] font-semibold">
        {title}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={removeLabel}
        onClick={onRemove}
      >
        <Trash2Icon className="size-4" />
        Remove
      </Button>
    </div>
  );
}

function ArrayError({ message }: { message?: string }) {
  return message ? <p className="text-sm text-destructive">{message}</p> : null;
}

// ---------------------------------------------------------------------------
// Line items
// ---------------------------------------------------------------------------

const LINE_KIND_ITEMS = SOA_LINE_KINDS.map((kind) => ({
  value: kind,
  label: SOA_LINE_KIND_LABELS[kind],
}));

const LINE_PLACEHOLDERS: Record<SoaLineKind, string> = {
  item: "Shanghai + Beijing Twin Cities – Adult",
  heading: "INCLUSIONS:",
  text: "*23 kg check-in baggage | 7 kg hand carry",
  note: "Airline conversion rate: $1 = PHP 65 (as of 11/27/26) | Subject to change",
};

function newLine(kind: SoaLineKind): SoaLineItem {
  return kind === "item"
    ? { kind, description: "", quantity: 1, unitPrice: undefined, unitLabel: "" }
    : { kind, description: "" };
}

/**
 * The SOA's lines, in print order: priced items plus headings, text lines
 * and small notes (e.g. an INCLUSIONS: heading with the inclusions under
 * it). Only priced items add to the total.
 */
export function SoaLineItemsFields({ onRequestRemove }: { onRequestRemove: RequestRemove }) {
  const form = useFormContext<SoaFormValues>();
  const items = useFieldArray({ control: form.control, name: "lineItems" });
  const watched = useWatch({ control: form.control, name: "lineItems" }) ?? [];
  const totals = useLiveTotals();

  /** Appends poster items; the untouched blank starter row is dropped first. */
  function importFromPoster(imported: SoaPosterLineItem[]) {
    const rows: SoaLineItem[] = imported.map((item) => ({
      kind: "item",
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice ?? undefined,
      unitLabel: "",
    }));
    const current = form.getValues("lineItems");
    if (current.length === 1 && isBlankSoaLineItem(current[0])) {
      items.replace(rows);
    } else {
      items.append(rows, { shouldFocus: false });
    }
  }

  /** Switching kind keeps the text; a new priced item starts at qty 1. */
  function changeKind(index: number, kind: SoaLineKind) {
    const current = form.getValues(`lineItems.${index}`);
    const opts = { shouldDirty: true };
    form.setValue(`lineItems.${index}.kind`, kind, opts);
    if (kind === "item") {
      if (current.quantity === undefined) form.setValue(`lineItems.${index}.quantity`, 1, opts);
      if (current.unitLabel === undefined) form.setValue(`lineItems.${index}.unitLabel`, "", opts);
    } else {
      form.setValue(`lineItems.${index}.quantity`, undefined, opts);
      form.setValue(`lineItems.${index}.unitPrice`, undefined, opts);
      form.setValue(`lineItems.${index}.unitLabel`, undefined, opts);
      form.clearErrors([`lineItems.${index}.quantity`, `lineItems.${index}.unitPrice`]);
    }
  }

  // Priced items are numbered 1, 2, 3...; other lines aren't.
  const itemNumbers = items.fields.map((_, index) =>
    watched
      .slice(0, index + 1)
      .filter((line) => !line?.kind || line.kind === "item").length
  );

  return (
    <div className="flex flex-col gap-3">
      {items.fields.map((field, index) => {
        const kind: SoaLineKind = watched[index]?.kind || "item";
        const priced = kind === "item";
        const title = priced ? `Item ${itemNumbers[index]}` : SOA_LINE_KIND_LABELS[kind];
        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-heading text-[16px] leading-[1.2] font-semibold">
                {title}
              </span>
              <span className="ml-auto flex items-center gap-1">
                <Select
                  items={LINE_KIND_ITEMS}
                  value={kind}
                  onValueChange={(value) => value && changeKind(index, value as SoaLineKind)}
                >
                  <SelectTrigger size="sm" aria-label={`Type of line ${index + 1}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LINE_KIND_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Move line ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => items.move(index, index - 1)}
                >
                  <ArrowUpIcon className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Move line ${index + 1} down`}
                  disabled={index === items.fields.length - 1}
                  onClick={() => items.move(index, index + 1)}
                >
                  <ArrowDownIcon className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove line ${index + 1}`}
                  onClick={() =>
                    onRequestRemove(
                      Boolean(form.getValues(`lineItems.${index}.description`)),
                      title,
                      () => items.remove(index)
                    )
                  }
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </span>
            </div>
            <FormField
              control={form.control}
              name={`lineItems.${index}.description`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel className={priced ? undefined : "sr-only"}>
                    {priced ? "Description" : SOA_LINE_KIND_LABELS[kind]}
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type="text"
                      placeholder={LINE_PLACEHOLDERS[kind]}
                      className={
                        kind === "heading"
                          ? "font-semibold"
                          : kind === "note"
                            ? "text-xs italic"
                            : undefined
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {priced ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[90px_1fr_1fr_1fr]">
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.quantity`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Qty</FormLabel>
                      <FormControl>
                        <Input {...numberInputProps(field)} min={0} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.unitLabel`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Unit (optional)</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value ?? ""} type="text" placeholder="Adults" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.unitPrice`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Unit price</FormLabel>
                      <FormControl>
                        <Input {...numberInputProps(field)} min={0} prefix="₱" placeholder="0.00" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">Amount</span>
                  <span className="flex h-8 items-center justify-end rounded-lg bg-muted px-2.5 text-sm font-medium tabular-nums">
                    {formatPeso(totals.lineAmounts[index] ?? 0)}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => items.append(newLine("item"))}>
          Add priced item
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => items.append(newLine("heading"))}>
          Add heading
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => items.append(newLine("text"))}>
          Add text line
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => items.append(newLine("note"))}>
          Add small note
        </Button>
        <SoaPosterImportButton onImport={importFromPoster} />
      </div>
      <ArrayError
        message={
          form.formState.errors.lineItems?.message ??
          form.formState.errors.lineItems?.root?.message
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Discounts & vouchers
// ---------------------------------------------------------------------------

const DISCOUNT_TYPE_ITEMS = [
  { value: "amount", label: "Fixed amount (₱)" },
  { value: "percent", label: "Percent of subtotal (%)" },
];

function voucherOptionLabel(voucher: SoaVoucherOption): string {
  return `${voucher.title} – ${voucher.valueLabel}${voucher.code ? ` (${voucher.code})` : ""}`;
}

export function SoaDiscountsFields({
  vouchers,
  onRequestRemove,
}: {
  vouchers: SoaVoucherOption[];
  onRequestRemove: RequestRemove;
}) {
  const form = useFormContext<SoaFormValues>();
  const discounts = useFieldArray({ control: form.control, name: "discounts" });
  const watched = useWatch({ control: form.control, name: "discounts" }) ?? [];
  const contactId = useWatch({ control: form.control, name: "contactId" });
  const totals = useLiveTotals();

  // The linked contact's own vouchers first, then the rest.
  const sortedVouchers = [...vouchers].sort(
    (a, b) =>
      Number(b.contactId === contactId && !!contactId) -
      Number(a.contactId === contactId && !!contactId)
  );

  return (
    <div className="flex flex-col gap-3">
      {discounts.fields.map((field, index) => {
        const row = watched[index];
        const isVoucher = row?.source === "voucher";
        const selectedVoucher =
          vouchers.find((voucher) => voucher.id === row?.voucherId) ?? null;
        const title = isVoucher ? `Voucher ${index + 1}` : `Discount ${index + 1}`;

        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
          >
            <RowHeader
              title={title}
              removeLabel={`Remove ${title}`}
              onRemove={() =>
                onRequestRemove(
                  Boolean(form.getValues(`discounts.${index}.label`)),
                  title,
                  () => discounts.remove(index)
                )
              }
            />

            {isVoucher && vouchers.length > 0 ? (
              <FormItem>
                <FormLabel>Pick from Vouchers (optional)</FormLabel>
                <Combobox
                  items={sortedVouchers}
                  value={selectedVoucher}
                  onValueChange={(voucher: SoaVoucherOption | null) => {
                    const opts = { shouldDirty: true, shouldValidate: false };
                    form.setValue(`discounts.${index}.voucherId`, voucher?.id ?? "", opts);
                    if (voucher) {
                      form.setValue(`discounts.${index}.label`, voucher.title, opts);
                      form.setValue(`discounts.${index}.voucherCode`, voucher.code ?? "", opts);
                    }
                  }}
                  itemToStringLabel={voucherOptionLabel}
                >
                  <ComboboxInputGroup>
                    <ComboboxInput placeholder="Search vouchers..." />
                    {selectedVoucher ? <ComboboxClear /> : <ComboboxTrigger />}
                  </ComboboxInputGroup>
                  <ComboboxPortal>
                    <ComboboxPositioner>
                      <ComboboxPopup>
                        <ComboboxEmpty>No vouchers found.</ComboboxEmpty>
                        <ComboboxList>
                          {(voucher: SoaVoucherOption) => (
                            <ComboboxItem key={voucher.id} value={voucher}>
                              {voucherOptionLabel(voucher)}
                            </ComboboxItem>
                          )}
                        </ComboboxList>
                      </ComboboxPopup>
                    </ComboboxPositioner>
                  </ComboboxPortal>
                </Combobox>
                {selectedVoucher ? (
                  <FormDescription>
                    Voucher value: <span className="font-medium">{selectedVoucher.valueLabel}</span>.
                    Enter the amount it takes off below.
                  </FormDescription>
                ) : null}
              </FormItem>
            ) : null}

            <div className={isVoucher ? "grid gap-3 sm:grid-cols-[1fr_200px]" : "grid gap-3"}>
              <FormField
                control={form.control}
                name={`discounts.${index}.label`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{isVoucher ? "Voucher name" : "Discount name"}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type="text"
                        placeholder={isVoucher ? "Partner hotel voucher" : "Early bird discount"}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {isVoucher ? (
                <FormField
                  control={form.control}
                  name={`discounts.${index}.voucherCode`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Code (optional)</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value ?? ""} type="text" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_1fr]">
              <FormField
                control={form.control}
                name={`discounts.${index}.type`}
                render={({ field }) => (
                  <FormItem className="col-span-2 sm:col-span-1">
                    <FormLabel>Type</FormLabel>
                    <Select
                      items={DISCOUNT_TYPE_ITEMS}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {DISCOUNT_TYPE_ITEMS.map((item) => (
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
                name={`discounts.${index}.value`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{row?.type === "percent" ? "Percent" : "Amount"}</FormLabel>
                    <FormControl>
                      <Input
                        {...numberInputProps(field)}
                        min={0}
                        prefix={row?.type === "percent" ? undefined : "₱"}
                        suffix={row?.type === "percent" ? "%" : undefined}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Less</span>
                <span className="flex h-8 items-center justify-end rounded-lg bg-muted px-2.5 text-sm font-medium text-destructive tabular-nums">
                  {formatPeso(-(totals.discountAmounts[index] ?? 0))}
                </span>
              </div>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            discounts.append({
              source: "discount",
              label: "",
              type: "amount",
              value: BLANK_NUMBER,
              voucherId: "",
              voucherCode: "",
            })
          }
        >
          Add discount
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            discounts.append({
              source: "voucher",
              label: "",
              type: "amount",
              value: BLANK_NUMBER,
              voucherId: "",
              voucherCode: "",
            })
          }
        >
          Add voucher
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payments received
// ---------------------------------------------------------------------------

/** Both SOA forms have a payments list; this is all these fields need. */
type PaymentsFormValues = { payments: SoaPayment[] };

const METHOD_ITEMS = [
  { value: "none", label: "Not recorded" },
  ...PAYMENT_METHODS.map((method) => ({ value: method, label: PAYMENT_METHOD_LABELS[method] })),
];

export function SoaPaymentsFields({
  onRequestRemove,
  defaultDate,
  renderPaymentActions,
}: {
  onRequestRemove: RequestRemove;
  defaultDate: () => string;
  /** Extra buttons under a payment (e.g. Send receipt), by its id. */
  renderPaymentActions?: (paymentId: string) => React.ReactNode;
}) {
  const form = useFormContext<PaymentsFormValues>();
  const payments = useFieldArray({ control: form.control, name: "payments", keyName: "key" });

  return (
    <div className="flex flex-col gap-3">
      {payments.fields.map((field, index) => (
        <div
          key={field.key}
          className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
        >
          <RowHeader
            title={`Payment ${index + 1}`}
            removeLabel={`Remove payment ${index + 1}`}
            onRemove={() =>
              onRequestRemove(
                Number.isFinite(form.getValues(`payments.${index}.amount`)),
                `Payment ${index + 1}`,
                () => payments.remove(index)
              )
            }
          />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[160px_1fr]">
            <FormField
              control={form.control}
              name={`payments.${index}.date`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Date paid</FormLabel>
                  <FormControl>
                    <Input {...field} type="date" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={`payments.${index}.amount`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount</FormLabel>
                  <FormControl>
                    <Input {...numberInputProps(field)} min={0} prefix="₱" placeholder="0.00" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[160px_1fr]">
            <FormField
              control={form.control}
              name={`payments.${index}.method`}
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
              name={`payments.${index}.reference`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Reference (optional)</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      type="text"
                      placeholder="GCash ref. no., bank ref., OR no."
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={form.control}
            name={`payments.${index}.purpose`}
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
                <FormDescription>Printed on the Acknowledgement Receipt.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          {renderPaymentActions && field.id ? renderPaymentActions(field.id) : null}
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() =>
          payments.append({
            id: newPaymentId(),
            date: defaultDate(),
            amount: BLANK_NUMBER,
            method: "",
            reference: "",
            purpose: "",
          })
        }
      >
        Add payment
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Taxes
// ---------------------------------------------------------------------------

/**
 * Taxes from the tax settings page, ticked per SOA. A tax already on this
 * SOA keeps the rate it was added with, even if the setting changed since
 * (untick and tick it again for the new rate).
 */
export function SoaTaxesFields({ taxes: available }: { taxes: SoaTaxOption[] }) {
  const form = useFormContext<SoaFormValues>();
  const selected = useWatch({ control: form.control, name: "taxes" }) ?? [];
  const totals = useLiveTotals();

  const options: SoaTax[] = [
    ...selected.filter((tax) => !available.some((a) => a.id === tax.taxId)),
    ...available.map(
      (tax) =>
        selected.find((s) => s.taxId === tax.id) ?? {
          taxId: tax.id,
          name: tax.name,
          rate: tax.rate,
        }
    ),
  ];

  function toggle(tax: SoaTax, checked: boolean) {
    const current = form.getValues("taxes") ?? [];
    const next = checked
      ? [...current.filter((t) => t.taxId !== tax.taxId), tax]
      : current.filter((t) => t.taxId !== tax.taxId);
    form.setValue("taxes", next, { shouldDirty: true, shouldValidate: true });
  }

  if (options.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No taxes are set up. An Admin can add them on the Taxes settings page.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {options.map((tax) => {
        const index = selected.findIndex((s) => s.taxId === tax.taxId);
        const isOn = index >= 0;
        const current = available.find((a) => a.id === tax.taxId);
        const rateChanged = isOn && current && current.rate !== tax.rate;
        return (
          <label
            key={tax.taxId}
            className="flex items-center gap-3 rounded-lg border border-input bg-muted/30 p-3 text-sm"
          >
            <Checkbox
              checked={isOn}
              onCheckedChange={(checked) => toggle(tax, checked === true)}
              aria-label={`Add ${taxLabel(tax)}`}
            />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{taxLabel(tax)}</span>
              {rateChanged ? (
                <span className="block text-muted-foreground">
                  Saved at {tax.rate}%. The current rate is {current.rate}% — untick and tick
                  again to use it.
                </span>
              ) : !current ? (
                <span className="block text-muted-foreground">
                  No longer on the Taxes settings page. Kept on this SOA as saved.
                </span>
              ) : null}
            </span>
            <span className="shrink-0 tabular-nums">
              {isOn ? formatPeso(totals.taxAmounts[index] ?? 0) : "—"}
            </span>
          </label>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Installments (payment schedule)
// ---------------------------------------------------------------------------

const INSTALLMENT_STATUS: Record<
  InstallmentStatus,
  { label: string; variant: "secondary" | "outline" }
> = {
  paid: { label: "Paid", variant: "secondary" },
  partial: { label: "Partly paid", variant: "outline" },
  unpaid: { label: "Unpaid", variant: "outline" },
};

export function SoaInstallmentsFields({
  onRequestRemove,
  defaultDate,
}: {
  onRequestRemove: RequestRemove;
  defaultDate: () => string;
}) {
  const form = useFormContext<SoaFormValues>();
  const installments = useFieldArray({ control: form.control, name: "installments" });
  const watched = useWatch({ control: form.control, name: "installments" }) ?? [];
  const totals = useLiveTotals();
  const progress = applyPaymentsToInstallments(watched, totals.totalPaid);

  const totalCents = Math.round(totals.total * 100);
  const unscheduledCents = totalCents - sumCents(watched.map((i) => i.amount));

  /** A new row defaults to whatever of the total isn't scheduled yet. */
  function addInstallment() {
    installments.append({
      dueDate: defaultDate(),
      label: "",
      amount: unscheduledCents > 0 ? unscheduledCents / 100 : BLANK_NUMBER,
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {installments.fields.map((field, index) => {
        const status = progress[index]?.status ?? "unpaid";
        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-heading text-[16px] leading-[1.2] font-semibold">
                Installment {index + 1}
                <Badge variant={INSTALLMENT_STATUS[status].variant}>
                  {INSTALLMENT_STATUS[status].label}
                </Badge>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove installment ${index + 1}`}
                onClick={() =>
                  onRequestRemove(
                    Number.isFinite(form.getValues(`installments.${index}.amount`)),
                    `Installment ${index + 1}`,
                    () => installments.remove(index)
                  )
                }
              >
                <Trash2Icon className="size-4" />
                Remove
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[160px_1fr_1fr]">
              <FormField
                control={form.control}
                name={`installments.${index}.dueDate`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Due date</FormLabel>
                    <FormControl>
                      <Input {...field} type="date" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`installments.${index}.amount`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Amount</FormLabel>
                    <FormControl>
                      <Input {...numberInputProps(field)} min={0} prefix="₱" placeholder="0.00" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`installments.${index}.label`}
                render={({ field }) => (
                  <FormItem className="col-span-2 sm:col-span-1">
                    <FormLabel>Description (optional)</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        type="text"
                        placeholder={index === 0 ? "Downpayment" : "2nd payment"}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        );
      })}

      {installments.fields.length > 0 && unscheduledCents !== 0 ? (
        <p className="text-sm text-destructive">
          {unscheduledCents > 0
            ? `${formatPeso(unscheduledCents / 100)} of the total isn't scheduled yet.`
            : `The installments are ${formatPeso(-unscheduledCents / 100)} more than the total.`}{" "}
          They must add up to {formatPeso(totals.total)}.
        </p>
      ) : null}
      <ArrayError
        message={
          form.formState.errors.installments?.message ??
          form.formState.errors.installments?.root?.message
        }
      />

      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={addInstallment}
      >
        Add installment
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live summary
// ---------------------------------------------------------------------------

function SummaryRow({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${className ?? ""}`}>
      <span className="min-w-0">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

/** A fixed amount added after taxes; blank = no service charge. */
export function SoaServiceChargeField() {
  const form = useFormContext<SoaFormValues>();
  return (
    <FormField
      control={form.control}
      name="serviceCharge"
      render={({ field }) => (
        <FormItem className="sm:max-w-xs">
          <FormLabel>Service charge (optional)</FormLabel>
          <FormControl>
            <Input {...numberInputProps(field)} min={0} prefix="₱" placeholder="0.00" />
          </FormControl>
          <FormDescription>
            A fixed amount added after taxes. It isn&apos;t taxed or discounted.
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export function SoaSummary() {
  const { control } = useFormContext<SoaFormValues>();
  const discounts = useWatch({ control, name: "discounts" }) ?? [];
  const taxes = useWatch({ control, name: "taxes" }) ?? [];
  const [installments, dueDate] = useWatch({ control, name: ["installments", "dueDate"] });
  const totals = useLiveTotals();
  const isCredit = totals.balance < 0;
  const nextDue = computeNextDueDate({
    installments: installments ?? [],
    dueDate,
    balance: totals.balance,
    totalPaid: totals.totalPaid,
  });

  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <SummaryRow label="Subtotal" value={formatPeso(totals.subtotal)} />
      {discounts.map((discount, index) => (
        <SummaryRow
          key={index}
          label={discountLabel(discount)}
          value={formatPeso(-(totals.discountAmounts[index] ?? 0))}
          className="text-destructive"
        />
      ))}
      {taxes.length > 0 ? (
        <>
          {discounts.length > 0 ? (
            <SummaryRow
              label="Amount before tax"
              value={formatPeso(totals.taxableAmount)}
              className="border-t pt-1.5"
            />
          ) : null}
          {taxes.map((tax, index) => (
            <SummaryRow
              key={tax.taxId}
              label={`Add: ${taxLabel(tax)}`}
              value={formatPeso(totals.taxAmounts[index] ?? 0)}
            />
          ))}
        </>
      ) : null}
      {totals.serviceCharge > 0 ? (
        <SummaryRow label="Service charge" value={formatPeso(totals.serviceCharge)} />
      ) : null}
      <SummaryRow
        label="Total amount"
        value={formatPeso(totals.total)}
        className="border-t pt-1.5 font-semibold"
      />
      {totals.totalPaid > 0 ? (
        <SummaryRow label="Payments received" value={formatPeso(-totals.totalPaid)} />
      ) : null}
      <SummaryRow
        label={isCredit ? "Credit balance" : "Balance due"}
        value={formatPeso(Math.abs(totals.balance))}
        className="mt-1 rounded-lg bg-primary px-3 py-2 text-base font-semibold text-primary-foreground"
      />
      {nextDue ? (
        <SummaryRow
          label="Next payment due"
          value={format(parseISO(nextDue), "MMM d, yyyy")}
          className="px-3 text-muted-foreground"
        />
      ) : null}
    </div>
  );
}
