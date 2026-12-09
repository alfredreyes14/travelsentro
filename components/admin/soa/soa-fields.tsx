"use client";

import { createContext, useContext, useState } from "react";
import {
  useFieldArray,
  useFormContext,
  useWatch,
  type ControllerRenderProps,
} from "react-hook-form";
import { format, parseISO } from "date-fns";
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from "lucide-react";

import {
  newSoaLine,
  type SoaFee,
  type SoaFormValues,
  type SoaLineSection,
  type SoaPayment,
  type SoaTax,
  todayInManila,
} from "./soa-form-schema";
import { wholeNumberInputProps } from "./whole-number-input";
import type { RequestRemove } from "@/components/admin/itinerary-fields/remove-confirmation";
import {
  applyPaymentsToInstallments,
  computeNextDueDate,
  computeSoaTotals,
  discountLabel,
  feeLabel,
  feeRateLabel,
  formatPeso,
  sumCents,
  taxLabel,
  type InstallmentStatus,
} from "@/lib/soa/totals";
import type { SoaFeeOption, SoaTaxOption, SoaVoucherOption } from "@/lib/soa/soa-options";
import type { PaymentTermOption } from "@/lib/payment-terms/schema";
import { buildScheduleFromRules } from "@/lib/payment-terms/schedule";
import { Textarea } from "@/components/ui/textarea";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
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

/**
 * Props for a money <Input>: "" while blank, a number otherwise. `stored`
 * must be `form.getValues(field.name)`; see wholeNumberInputProps for why.
 */
function numberInputProps(
  field: Pick<ControllerRenderProps, "name" | "ref" | "onBlur" | "onChange">,
  stored: unknown
) {
  const value = stored;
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

/**
 * The SOA's payments: the Acknowledgement Receipts linked to it, as saved.
 * They aren't form fields -- receipts are made and moved on their own --
 * so the form's live totals read them from here.
 */
const SoaPaymentsContext = createContext<SoaPayment[]>([]);
export const SoaPaymentsProvider = SoaPaymentsContext.Provider;
export function useSoaPayments(): SoaPayment[] {
  return useContext(SoaPaymentsContext);
}

function useLiveTotals() {
  const { control } = useFormContext<SoaFormValues>();
  const payments = useSoaPayments();
  const [lineItems, discounts, taxes, fees, pax, serviceCharge] = useWatch({
    control,
    name: ["lineItems", "discounts", "taxes", "fees", "pax", "serviceCharge"],
  });
  return computeSoaTotals({
    lineItems: lineItems ?? [],
    discounts: discounts ?? [],
    payments,
    taxes: taxes ?? [],
    fees: fees ?? [],
    pax,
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
// Line items: inclusions and exclusions
// ---------------------------------------------------------------------------

const DESCRIPTION_PLACEHOLDERS: Record<SoaLineSection, string> = {
  inclusion: "Adult / Daily hotel breakfast",
  exclusion: "Philippine travel tax",
};
const NOTE_PLACEHOLDER = "Airline conversion rate: $1 = PHP 65 (as of 11/27/26)";

/** What the price switch is called in each section. */
const PRICED_LABELS: Record<SoaLineSection, string> = {
  inclusion: "Has a price",
  exclusion: "Add to total",
};

/**
 * One section's lines (all share one `lineItems` array; each line says
 * which section it's in). Inclusions may carry a price; exclusions count
 * only when "Add to total" is on. Small notes print as small print.
 */
export function SoaLineItemsFields({
  section,
  onRequestRemove,
}: {
  section: SoaLineSection;
  onRequestRemove: RequestRemove;
}) {
  const form = useFormContext<SoaFormValues>();
  const items = useFieldArray({ control: form.control, name: "lineItems" });
  const watched = useWatch({ control: form.control, name: "lineItems" }) ?? [];
  const totals = useLiveTotals();

  // Indexes into the shared array, in order, for this section's lines.
  const indexes = items.fields
    .map((_, index) => index)
    .filter((index) => (watched[index]?.section ?? "inclusion") === section);

  function setPriced(index: number, priced: boolean) {
    const opts = { shouldDirty: true };
    form.setValue(`lineItems.${index}.priced`, priced, opts);
    if (priced) {
      if (form.getValues(`lineItems.${index}.quantity`) === undefined) {
        form.setValue(`lineItems.${index}.quantity`, 1, opts);
      }
      if (form.getValues(`lineItems.${index}.unitLabel`) === undefined) {
        form.setValue(`lineItems.${index}.unitLabel`, "", opts);
      }
    } else {
      form.setValue(`lineItems.${index}.quantity`, undefined, opts);
      form.setValue(`lineItems.${index}.unitPrice`, undefined, opts);
      form.setValue(`lineItems.${index}.unitLabel`, undefined, opts);
      form.clearErrors([`lineItems.${index}.quantity`, `lineItems.${index}.unitPrice`]);
    }
  }

  const noun = section === "inclusion" ? "inclusion" : "exclusion";

  return (
    <div className="flex flex-col gap-2">
      {indexes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {noun}s yet.</p>
      ) : null}
      {indexes.map((index, position) => {
        const field = items.fields[index];
        const line = watched[index];
        const isNote = line?.kind === "note";
        const priced = !isNote && line?.priced === true;
        const title = isNote ? "Small note" : `${noun[0].toUpperCase()}${noun.slice(1)} ${position + 1}`;
        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <FormField
                control={form.control}
                name={`lineItems.${index}.description`}
                render={({ field: input }) => (
                  <FormItem className="flex-1">
                    <FormLabel className="sr-only">{isNote ? "Small note" : "Description"}</FormLabel>
                    <FormControl>
                      <Input
                        {...input}
                        type="text"
                        placeholder={isNote ? NOTE_PLACEHOLDER : DESCRIPTION_PLACEHOLDERS[section]}
                        className={isNote ? "text-xs italic" : undefined}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex flex-wrap items-center gap-x-1 gap-y-2 sm:h-8 sm:flex-nowrap">
                {isNote ? (
                  <Badge variant="outline" className="mr-2">
                    Small note
                  </Badge>
                ) : (
                  <label className="mr-2 flex items-center gap-2 text-sm whitespace-nowrap">
                    <Switch
                      checked={priced}
                      onCheckedChange={(checked) => setPriced(index, checked)}
                      aria-label={`${PRICED_LABELS[section]}: ${title}`}
                    />
                    {PRICED_LABELS[section]}
                  </label>
                )}
                {!isNote && section === "exclusion" ? (
                  <label
                    className={`mr-2 flex items-center gap-2 text-sm whitespace-nowrap sm:w-30 ${
                      line?.optional ? "font-semibold text-red-600" : ""
                    }`}
                  >
                    <Checkbox
                      checked={line?.optional === true}
                      onCheckedChange={(checked) =>
                        form.setValue(`lineItems.${index}.optional`, checked === true, {
                          shouldDirty: true,
                        })
                      }
                      aria-label={`Optional: ${title}`}
                    />
                    {line?.optional ? "*OPTIONAL" : "Optional"}
                  </label>
                ) : null}
                <div className="ml-auto flex items-center gap-1 sm:ml-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${title} up`}
                    disabled={position === 0}
                    onClick={() => items.swap(index, indexes[position - 1])}
                  >
                    <ArrowUpIcon className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${title} down`}
                    disabled={position === indexes.length - 1}
                    onClick={() => items.swap(index, indexes[position + 1])}
                  >
                    <ArrowDownIcon className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${title}`}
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
                </div>
              </div>
            </div>
            {priced ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[90px_1fr_1fr_1fr]">
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.quantity`}
                  render={({ field: input }) => (
                    <FormItem>
                      <FormLabel>Qty</FormLabel>
                      <FormControl>
                        <Input {...wholeNumberInputProps(input, form.getValues(input.name))} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.unitLabel`}
                  render={({ field: input }) => (
                    <FormItem>
                      <FormLabel>Unit (optional)</FormLabel>
                      <FormControl>
                        <Input {...input} value={input.value ?? ""} type="text" placeholder="Adults" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`lineItems.${index}.unitPrice`}
                  render={({ field: input }) => (
                    <FormItem>
                      <FormLabel>Unit price</FormLabel>
                      <FormControl>
                        <Input {...numberInputProps(input, form.getValues(input.name))} min={0} prefix="₱" placeholder="0.00" />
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
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => items.append(newSoaLine(section))}
        >
          Add {noun}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => items.append(newSoaLine(section, "note"))}
        >
          Add small note
        </Button>
      </div>
      {section === "inclusion" ? (
        <ArrayError
          message={
            form.formState.errors.lineItems?.message ??
            form.formState.errors.lineItems?.root?.message
          }
        />
      ) : null}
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
  return `${voucher.voucherNo} · ${voucher.title} – ${voucher.valueLabel}${voucher.code ? ` (${voucher.code})` : ""}`;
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
                      // A partner's own code if it has one, else our voucher no.
                      form.setValue(`discounts.${index}.voucherCode`, voucher.code || voucher.voucherNo, opts);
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
                        {...numberInputProps(field, form.getValues(field.name))}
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
        No taxes are set up. An Admin can add them on the Taxes &amp; Fees settings page.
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
                  No longer on the Taxes &amp; Fees settings page. Kept on this SOA as saved.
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
// Fees
// ---------------------------------------------------------------------------

const sameFee = (a: SoaFee, b: { type: string; value: number }) =>
  a.type === b.type && a.value === b.value;

/**
 * Fees from the fees settings page, ticked per SOA. Like taxes, a fee
 * already on this SOA keeps how it was saved, even if the setting changed
 * since (untick and tick it again for the new value).
 */
export function SoaFeesFields({ fees: available }: { fees: SoaFeeOption[] }) {
  const form = useFormContext<SoaFormValues>();
  const selected = useWatch({ control: form.control, name: "fees" }) ?? [];
  const pax = useWatch({ control: form.control, name: "pax" });
  const totals = useLiveTotals();

  const options: SoaFee[] = [
    ...selected.filter((fee) => !available.some((a) => a.id === fee.feeId)),
    ...available.map(
      (fee) =>
        selected.find((s) => s.feeId === fee.id) ?? {
          feeId: fee.id,
          name: fee.name,
          type: fee.type,
          value: fee.value,
        }
    ),
  ];

  function toggle(fee: SoaFee, checked: boolean) {
    const current = form.getValues("fees") ?? [];
    const next = checked
      ? [...current.filter((f) => f.feeId !== fee.feeId), fee]
      : current.filter((f) => f.feeId !== fee.feeId);
    form.setValue("fees", next, { shouldDirty: true, shouldValidate: true });
    // The per-pax check sits on the pax field; re-run it when fees change.
    if (form.formState.isSubmitted) void form.trigger("pax");
  }

  if (options.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No fees are set up. An Admin can add them on the Taxes &amp; Fees settings page.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {options.map((fee) => {
        const index = selected.findIndex((s) => s.feeId === fee.feeId);
        const isOn = index >= 0;
        const current = available.find((a) => a.id === fee.feeId);
        const changed = isOn && current && !sameFee(fee, current);
        const needsPax = isOn && fee.type === "per_pax" && !(typeof pax === "number" && pax > 0);
        return (
          <label
            key={fee.feeId}
            className="flex items-center gap-3 rounded-lg border border-input bg-muted/30 p-3 text-sm"
          >
            <Checkbox
              checked={isOn}
              onCheckedChange={(checked) => toggle(fee, checked === true)}
              aria-label={`Add ${fee.name}`}
            />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{fee.name}</span>
              <span className="block text-muted-foreground">{feeRateLabel(fee)}</span>
              {changed ? (
                <span className="block text-muted-foreground">
                  Saved as {feeRateLabel(fee)}. It&apos;s now {feeRateLabel(current)} — untick and
                  tick again to use it.
                </span>
              ) : !current ? (
                <span className="block text-muted-foreground">
                  No longer on the Taxes &amp; Fees settings page. Kept on this SOA as saved.
                </span>
              ) : null}
              {needsPax ? (
                <span className="block text-destructive">
                  Enter the number of pax under Booking details.
                </span>
              ) : null}
            </span>
            <span className="shrink-0 tabular-nums">
              {isOn ? formatPeso(totals.feeAmounts[index] ?? 0) : "—"}
            </span>
          </label>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payment terms (from Settings > Variables > Payment Terms)
// ---------------------------------------------------------------------------

const NO_TERMS = "none";

/**
 * Pick payment terms: their wording fills in (and can be edited for this
 * SOA), and their payment plan fills in the payment schedule from the
 * current total, SOA date, departure date and pax. An empty schedule is
 * filled straight away; a schedule already there is only replaced when
 * staff ask (and confirm).
 */
export function SoaPaymentTermsFields({ terms }: { terms: PaymentTermOption[] }) {
  const form = useFormContext<SoaFormValues>();
  const totals = useLiveTotals();
  const [termsId, issueDate, travelStart, pax] = useWatch({
    control: form.control,
    name: ["paymentTermsId", "issueDate", "travelStart", "pax"],
  });
  const [message, setMessage] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const selected = terms.find((term) => term.id === termsId);
  const items = [
    { value: NO_TERMS, label: "None" },
    ...terms.map((term) => ({ value: term.id, label: term.name })),
  ];

  /** Fills the schedule from the term's plan; false (with a message) if it can't. */
  function fillSchedule(term: PaymentTermOption): boolean {
    const built = buildScheduleFromRules({
      rules: term.rules,
      total: totals.total,
      pax,
      issueDate,
      travelStart,
      today: todayInManila(),
    });
    if (!built.ok) {
      setMessage(built.error);
      return false;
    }
    form.setValue("installments", built.installments, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    setMessage(null);
    return true;
  }

  function pick(value: string | null) {
    const term = terms.find((t) => t.id === value);
    form.setValue("paymentTermsId", term?.id ?? "", { shouldDirty: true });
    form.setValue("paymentTerms", term?.termsText ?? "", { shouldDirty: true });
    setMessage(null);
    if (term && term.rules.length > 0 && form.getValues("installments").length === 0) {
      fillSchedule(term);
    }
  }

  function requestFill() {
    if (!selected) return;
    if (form.getValues("installments").length > 0) setConfirmReplace(true);
    else fillSchedule(selected);
  }

  return (
    <div className="flex flex-col gap-3">
      {terms.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No payment terms are set up yet. An Admin can add them in Settings → Variables →
          Payment Terms. You can still type terms below.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Terms</span>
          <Select
            items={items}
            value={selected ? selected.id : NO_TERMS}
            onValueChange={(value) => pick(value as string | null)}
          >
            <SelectTrigger className="w-full sm:w-80" aria-label="Payment terms">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <FormField
        control={form.control}
        name="paymentTerms"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Wording on the SOA</FormLabel>
            <FormControl>
              <Textarea
                {...field}
                value={field.value ?? ""}
                rows={3}
                placeholder="50% non-refundable downpayment upon booking. Balance due 30 days before departure."
              />
            </FormControl>
            <FormDescription>
              Changes here only affect this SOA. Leave blank to print no terms.
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />

      {selected && selected.rules.length > 0 ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={requestFill}
        >
          Fill in payment schedule from terms
        </Button>
      ) : null}
      {message ? <p className="text-sm text-destructive">{message}</p> : null}

      <AlertDialog open={confirmReplace} onOpenChange={setConfirmReplace}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the payment schedule?</AlertDialogTitle>
            <AlertDialogDescription>
              The payments already in the schedule will be replaced with ones worked out from
              {selected ? ` ${selected.name}` : " the terms"} and the current total.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (selected) fillSchedule(selected);
                setConfirmReplace(false);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payment schedule (stored as `installments`)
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
              <span className="flex flex-wrap items-center gap-2 font-heading text-[16px] leading-[1.2] font-semibold">
                <span className="whitespace-nowrap">Installment {index + 1}</span>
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
            <div className="grid gap-3 sm:grid-cols-[160px_1fr_1fr]">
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
                      <Input {...numberInputProps(field, form.getValues(field.name))} min={0} prefix="₱" placeholder="0.00" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`installments.${index}.label`}
                render={({ field }) => (
                  <FormItem>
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
            : `The payment schedule is ${formatPeso(-unscheduledCents / 100)} more than the total.`}{" "}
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
            <Input {...numberInputProps(field, form.getValues(field.name))} min={0} prefix="₱" placeholder="0.00" />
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
  const fees = useWatch({ control, name: "fees" }) ?? [];
  const [installments, dueDate, pax] = useWatch({
    control,
    name: ["installments", "dueDate", "pax"],
  });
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
      {fees.map((fee, index) => (
        <SummaryRow
          key={fee.feeId}
          label={`Add: ${feeLabel(fee, pax)}`}
          value={formatPeso(totals.feeAmounts[index] ?? 0)}
        />
      ))}
      {totals.serviceCharge > 0 ? (
        <SummaryRow label="Service charge" value={formatPeso(totals.serviceCharge)} />
      ) : null}
      <SummaryRow
        label="Total amount"
        value={formatPeso(totals.total)}
        className="border-t pt-1.5 font-semibold"
      />
      {totals.totalPaid > 0 ? (
        <SummaryRow label="Paid (receipts)" value={formatPeso(-totals.totalPaid)} />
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
