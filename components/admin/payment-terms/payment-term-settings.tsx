"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm, useFormContext, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Trash2Icon } from "lucide-react";

import { deletePaymentTerm, savePaymentTerm } from "@/actions/payment-terms";
import {
  MAX_PAYMENT_RULES,
  PAYMENT_AMOUNT_TYPE_LABELS,
  PAYMENT_DUE_TYPES,
  PAYMENT_DUE_TYPE_LABELS,
  paymentRuleSummary,
  paymentTermFormSchema,
  type PaymentRule,
  type PaymentTermFormValues,
  type PaymentTermRow,
} from "@/lib/payment-terms/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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
import { numberFieldValue } from "@/components/admin/number-field-value";

// Every payment but the last; the last is always the remaining balance.
const AMOUNT_ITEMS = (["percent", "fixed", "per_pax"] as const).map((value) => ({
  value,
  label: PAYMENT_AMOUNT_TYPE_LABELS[value],
}));
const DUE_ITEMS = PAYMENT_DUE_TYPES.map((value) => ({
  value,
  label: PAYMENT_DUE_TYPE_LABELS[value],
}));

/** The usual travel plan: half now, the rest 30 days before departure. */
const STARTER_PLAN: PaymentRule[] = [
  { label: "Downpayment", amountType: "percent", amount: 50, dueType: "soa_date" },
  { label: "Balance", amountType: "balance", dueType: "days_before_departure", days: 30 },
];

function numberInputProps(
  form: ReturnType<typeof useFormContext<PaymentTermFormValues>>,
  field: { name: string; ref: React.Ref<HTMLInputElement>; onBlur: () => void; onChange: (v: unknown) => void }
) {
  return {
    name: field.name,
    ref: field.ref,
    onBlur: field.onBlur,
    type: "number" as const,
    value: numberFieldValue(form.getValues(field.name as `rules.${number}.amount`)),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      field.onChange(event.target.value === "" ? undefined : event.target.valueAsNumber),
  };
}

function PaymentRuleFields() {
  const form = useFormContext<PaymentTermFormValues>();
  const rules = useFieldArray({ control: form.control, name: "rules" });
  const watched = useWatch({ control: form.control, name: "rules" }) ?? [];
  const rulesError =
    form.formState.errors.rules?.message ?? form.formState.errors.rules?.root?.message;

  if (rules.fields.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          No payment plan: picking these terms on an SOA only fills in the wording.
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => rules.replace(STARTER_PLAN)}
        >
          Add payment plan
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {rules.fields.map((field, index) => {
        const isBalance = index === rules.fields.length - 1;
        const rule = watched[index] ?? {};
        const isPercent = rule.amountType === "percent";
        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 rounded-lg border border-input bg-muted/30 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {isBalance ? "Last payment: remaining balance" : `Payment ${index + 1}`}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={isBalance ? "Remove payment plan" : `Remove payment ${index + 1}`}
                onClick={() => (isBalance ? rules.replace([]) : rules.remove(index))}
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name={`rules.${index}.label`}
                render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>Name on the SOA (optional)</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder={isBalance ? "Balance" : "Downpayment"}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {isBalance ? null : (
                <>
                  <FormField
                    control={form.control}
                    name={`rules.${index}.amountType`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Amount</FormLabel>
                        <Select
                          items={AMOUNT_ITEMS}
                          value={field.value}
                          onValueChange={field.onChange}
                        >
                          <FormControl>
                            <SelectTrigger className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {AMOUNT_ITEMS.map((item) => (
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
                    name={`rules.${index}.amount`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{isPercent ? "Percent" : "Pesos"}</FormLabel>
                        <FormControl>
                          <Input
                            {...numberInputProps(form, field)}
                            inputMode="decimal"
                            step="0.01"
                            min={0}
                            {...(isPercent ? { suffix: "%" } : { prefix: "₱" })}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </>
              )}
              <FormField
                control={form.control}
                name={`rules.${index}.dueType`}
                render={({ field }) => (
                  <FormItem className={rule.dueType === "soa_date" ? "col-span-2" : undefined}>
                    <FormLabel>Due</FormLabel>
                    <Select items={DUE_ITEMS} value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {DUE_ITEMS.map((item) => (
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
              {rule.dueType === "soa_date" ? null : (
                <FormField
                  control={form.control}
                  name={`rules.${index}.days`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Days</FormLabel>
                      <FormControl>
                        <Input
                          {...numberInputProps(form, field)}
                          inputMode="numeric"
                          step="1"
                          min={0}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              {isBalance ? (
                // The balance row has no amount picker, so its message shows here.
                <FormField
                  control={form.control}
                  name={`rules.${index}.amountType`}
                  render={() => (
                    <FormItem className="col-span-2">
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}
            </div>
          </div>
        );
      })}
      {rulesError ? <p className="text-sm text-destructive">{rulesError}</p> : null}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        disabled={rules.fields.length >= MAX_PAYMENT_RULES}
        onClick={() =>
          // New payments go before the balance, which stays last.
          rules.insert(rules.fields.length - 1, {
            label: "",
            amountType: "percent",
            amount: undefined,
            dueType: "days_after_soa",
            days: 30,
          })
        }
      >
        Add payment
      </Button>
    </div>
  );
}

function PaymentTermForm({
  term,
  onSaved,
}: {
  term: PaymentTermRow | null;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const form = useForm<PaymentTermFormValues>({
    resolver: zodResolver(paymentTermFormSchema),
    defaultValues: term
      ? {
          name: term.name,
          termsText: term.termsText,
          rules: term.rules,
          isActive: term.isActive,
          isDefault: term.isDefault,
        }
      : {
          name: "",
          termsText: "",
          rules: STARTER_PLAN,
          isActive: true,
          isDefault: false,
        },
  });

  async function onSubmit(values: PaymentTermFormValues) {
    setIsSaving(true);
    try {
      const result = await savePaymentTerm(values, term?.id);
      if (result.ok) {
        toast.success(term ? "Payment terms saved." : "Payment terms added.");
        onSaved();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong saving the payment terms. Please try again.");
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
                <Input {...field} type="text" placeholder="Standard 50/50" />
              </FormControl>
              <FormDescription>Only staff see this, in the SOA&apos;s dropdown.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="termsText"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Wording on the SOA</FormLabel>
              <FormControl>
                <Textarea
                  {...field}
                  rows={4}
                  placeholder="50% non-refundable downpayment upon booking. Balance due 30 days before departure."
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Payment plan</p>
          <p className="text-sm text-muted-foreground">
            Fills in the SOA&apos;s payment schedule. The last payment is always whatever is
            left, so the schedule always matches the total.
          </p>
          <PaymentRuleFields />
        </div>
        <FormField
          control={form.control}
          name="isActive"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <FormLabel>Available on SOAs</FormLabel>
                <FormDescription>
                  Turn off to stop offering them. SOAs that already use them keep their wording.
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
          name="isDefault"
          render={({ field }) => (
            <FormItem className="flex flex-row items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <FormLabel>Default on new SOAs</FormLabel>
                <FormDescription>
                  New SOAs start with these terms. Only one set can be the default.
                </FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        {term ? (
          <p className="text-sm text-muted-foreground">
            Changes don&apos;t touch saved SOAs. They keep the wording and schedule they were
            saved with.
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={isSaving} className="self-end">
          {isSaving ? "Saving..." : term ? "Save" : "Add payment terms"}
        </Button>
      </form>
    </Form>
  );
}

export function PaymentTermSettings({ terms }: { terms: PaymentTermRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<PaymentTermRow | null | "new">(null);
  const [pendingDelete, setPendingDelete] = useState<PaymentTermRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const result = await deletePaymentTerm(pendingDelete.id);
      if (result.ok) {
        toast.success(`${pendingDelete.name} deleted.`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong deleting the payment terms. Please try again.");
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  }

  return (
    <>
      <Card className="gap-0 p-0">
        {terms.length === 0 ? (
          <p className="p-8 text-center text-muted-foreground">No payment terms yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {terms.map((term) => (
              <li key={term.id} className="flex flex-wrap items-start gap-3 p-4 sm:px-6">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {term.name}
                    {term.isActive ? null : <Badge variant="outline">Off</Badge>}
                    {term.isActive && term.isDefault ? (
                      <Badge variant="secondary">Default</Badge>
                    ) : null}
                  </span>
                  <span className="text-sm whitespace-pre-line text-muted-foreground">
                    {term.termsText}
                  </span>
                  {term.rules.length > 0 ? (
                    <ul className="text-sm tabular-nums text-muted-foreground">
                      {term.rules.map((rule, index) => (
                        <li key={index}>• {paymentRuleSummary(rule)}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(term)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingDelete(term)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Button size="lg" className="self-start" onClick={() => setEditing("new")}>
        Add payment terms
      </Button>

      <Card className="gap-2 p-5 text-sm text-muted-foreground sm:p-6">
        <p className="font-medium text-foreground">How payment terms work on SOAs</p>
        <p>
          Staff pick terms on the SOA form. The wording prints on the SOA under the payment
          schedule, and the payment plan fills in the schedule from the SOA&apos;s total, date,
          departure date and pax.
        </p>
        <p>
          A due date that has already passed (e.g. a last-minute booking) becomes today. Staff
          can still change the schedule by hand.
        </p>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add payment terms" : "Edit payment terms"}</DialogTitle>
            <DialogDescription>
              The wording customers see, and an optional plan for the payment schedule.
            </DialogDescription>
          </DialogHeader>
          {editing !== null ? (
            <PaymentTermForm
              term={editing === "new" ? null : editing}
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
              They won&apos;t be offered on SOAs any more. SOAs that already use them keep their
              wording. To stop offering them for now, turn off &ldquo;Available on SOAs&rdquo;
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
