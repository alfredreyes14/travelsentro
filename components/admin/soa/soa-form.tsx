"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { createSoa, updateSoa } from "@/actions/soa";
import { sumCents } from "@/lib/soa/totals";
import {
  emptySoaValues,
  soaFormSchemaFor,
  todayInManila,
  type SoaFormValues,
  type SoaPayment,
} from "./soa-form-schema";
import {
  SoaDiscountsFields,
  SoaFeesFields,
  SoaInstallmentsFields,
  SoaLineItemsFields,
  SoaPaymentsProvider,
  SoaPaymentTermsField,
  SoaServiceChargeField,
  SoaSummary,
  SoaTaxesFields,
} from "./soa-fields";
import { SoaReceiptsSection } from "./soa-receipts-section";
import type { LinkableReceipt } from "@/lib/receipts/receipt-options";
import { useSoaQuotePrefill } from "./soa-quote-prefill";
import { SoaPosterImportCard } from "./soa-poster-import";
import type { PaymentOptionForPdf } from "@/lib/payment-options/schema";
import {
  SoaActionBar,
  SoaBillToFields,
  SoaBookingFields,
  SoaRemarksField,
  SoaSection,
  type SoaEmailDefaults,
} from "./soa-shared";
import type {
  SoaContactOption,
  SoaFeeOption,
  SoaPackageOption,
  SoaQuoteOption,
  SoaTaxOption,
  SoaVoucherOption,
} from "@/lib/soa/soa-options";
import { useRemoveConfirmation } from "@/components/admin/itinerary-fields/remove-confirmation";
import { Form } from "@/components/ui/form";
import { useCan } from "@/components/admin/permissions-provider";

const GENERIC_ERROR_MESSAGE =
  "Something went wrong saving your changes. Please try again.";

/**
 * Create (no soaId) or edit an SOA built in the SOA maker. Create mode
 * lives in memory until the first save, then redirects to the SOA's own
 * page where it can be viewed, downloaded and emailed.
 */
export function SoaForm({
  soaId,
  defaultValues,
  contacts,
  quotes,
  vouchers,
  packages,
  taxes,
  fees,
  existingTags,
  canCreateContact,
  emailDefaults,
  readOnly = false,
  payments = [],
  linkableReceipts = [],
  paymentOptions,
}: {
  soaId?: string;
  defaultValues?: SoaFormValues;
  contacts: SoaContactOption[];
  quotes: SoaQuoteOption[];
  vouchers: SoaVoucherOption[];
  packages: SoaPackageOption[];
  taxes: SoaTaxOption[];
  fees: SoaFeeOption[];
  existingTags: string[];
  canCreateContact: boolean;
  emailDefaults?: SoaEmailDefaults;
  /** A deleted SOA: shown, not changed (restore it first). */
  readOnly?: boolean;
  /** The SOA's Acknowledgement Receipts, as saved. */
  payments?: SoaPayment[];
  /** Receipts on other SOAs that can be linked (moved) here. */
  linkableReceipts?: LinkableReceipt[];
  /** The payment options set on the Payment Options page; printed on the SOA. */
  paymentOptions: PaymentOptionForPdf[];
}) {
  const canSave = useCan("soa", soaId ? "update" : "create") && !readOnly;
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  // The payment schedule only has to cover what the ARs haven't paid. The
  // resolver reads the latest amount, so linking an AR updates the rule.
  const totalPaid = sumCents(payments.map((p) => p.amount)) / 100;
  const resolver = useMemo(() => zodResolver(soaFormSchemaFor(totalPaid)), [totalPaid]);
  const resolverRef = useRef(resolver);
  useEffect(() => {
    resolverRef.current = resolver;
  }, [resolver]);
  const form = useForm<SoaFormValues>({
    resolver: (values, context, options) => resolverRef.current(values, context, options),
    defaultValues: defaultValues ?? emptySoaValues(),
  });
  // One field array for both Inclusions and Exclusions (see SoaLineItemsFields).
  const lineItems = useFieldArray({ control: form.control, name: "lineItems" });

  const { requestRemove, dialog: removeDialog } = useRemoveConfirmation("statement");
  const { applyQuote, dialog: quoteDialog } = useSoaQuotePrefill(form);
  const [isPreviewing, setIsPreviewing] = useState(false);

  /**
   * Opens the PDF of the form as it is now, without saving. The tab is
   * opened first (inside the click) so pop-up blockers allow it, then
   * pointed at the PDF once it's ready.
   */
  async function preview() {
    if (!(await form.trigger())) {
      toast.error("Please fix the highlighted fields before previewing.");
      return;
    }
    const tab = window.open("", "_blank");
    setIsPreviewing(true);
    try {
      const response = await fetch("/admin/soa/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soaId, values: form.getValues() }),
      });
      const isPdf = response.headers.get("Content-Type")?.includes("application/pdf");
      if (!response.ok || !isPdf) {
        const body = isPdf ? null : await response.json().catch(() => null);
        throw new Error(body?.error ?? "Couldn't make the preview. Please try again.");
      }
      const url = URL.createObjectURL(await response.blob());
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
      // Long enough for the tab to load it.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab?.close();
      toast.error(
        err instanceof Error ? err.message : "Couldn't make the preview. Please try again."
      );
    } finally {
      setIsPreviewing(false);
    }
  }

  async function onSubmit(values: SoaFormValues) {
    setIsSubmitting(true);
    try {
      if (soaId) {
        const result = await updateSoa(soaId, values);
        if (result.ok) {
          toast.success("Statement saved.");
          form.reset(values);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      } else {
        const result = await createSoa(values);
        if (result.ok && result.id) {
          toast.success("Statement created.");
          // Stay disabled while navigating so a second click can't create a duplicate.
          router.push(`/admin/soa/${result.id}`);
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

  return (
    <SoaPaymentsProvider value={payments}>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit, () =>
            toast.error("Please fix the highlighted fields before saving.")
          )}
          className="flex flex-col gap-6"
          noValidate
        >
          <fieldset disabled={!canSave} className="contents">
            {canSave ? <SoaPosterImportCard /> : null}

            <SoaSection title="Bill to">
              <SoaBillToFields
                contacts={contacts}
                quotes={quotes}
                existingTags={existingTags}
                canCreateContact={canCreateContact}
                onQuoteLinked={applyQuote}
              />
            </SoaSection>

            <SoaSection
              title="Booking details"
              description="For the sales dashboard. Travel dates also print on the SOA."
            >
              <SoaBookingFields packages={packages} />
            </SoaSection>

            <SoaSection
              title="Inclusions"
              description="What the package covers. Give a line a price (e.g. Adult 1 × ₱51,935) and it adds to the total; lines without a price just print."
            >
              <SoaLineItemsFields section="inclusion" items={lineItems} onRequestRemove={requestRemove} />
            </SoaSection>

            <SoaSection
              title="Exclusions"
              description="What the package doesn't cover. They print without a price unless you switch on “Add to total” for one the customer pays through you (e.g. travel tax)."
            >
              <SoaLineItemsFields section="exclusion" items={lineItems} onRequestRemove={requestRemove} />
            </SoaSection>

            <SoaSection
              title="Discounts & vouchers"
              description="Percent discounts are taken from the subtotal. Discounts never bring the total below ₱0."
            >
              <SoaDiscountsFields vouchers={vouchers} onRequestRemove={requestRemove} />
            </SoaSection>

            <SoaSection
              title="Taxes & service charge"
              description="Prices are tax-exclusive: a ticked tax is added on top of the amount after discounts."
            >
              <SoaTaxesFields taxes={taxes} />
              <SoaServiceChargeField />
            </SoaSection>

            <SoaSection
              title="Fees"
              description="From Settings → Variables → Taxes & Fees. A ticked fee prints as its own line and is added after taxes (fees aren't taxed)."
            >
              <SoaFeesFields fees={fees} />
            </SoaSection>

            <SoaSection
              title="Payments (Acknowledgement Receipts)"
              description="Downpayments and partial payments are recorded as receipts in the Receipts module. They are deducted from the total to get the balance due."
            >
              <SoaReceiptsSection
                soaId={soaId}
                payments={payments}
                linkable={linkableReceipts}
                readOnly={readOnly}
              />
            </SoaSection>

            <SoaSection
              title="Payment terms"
              description="Printed on the SOA under the payment schedule, one line per line. Leave blank to print none."
            >
              <SoaPaymentTermsField />
            </SoaSection>

            <SoaSection
              title="Payment schedule (optional)"
              description="Split the balance into dated payments. Receipts are applied to the earliest unpaid installment first."
            >
              <SoaInstallmentsFields onRequestRemove={requestRemove} defaultDate={todayInManila} />
            </SoaSection>

            <SoaSection
              title="Remarks"
              description="Anything else for the customer. Printed at the bottom. Bank / e-wallet details print on their own from Payment Options."
            >
              <SoaRemarksField />
            </SoaSection>

            <SoaSection
              title="Payment options"
              description="Printed on the SOA while it has a balance. Set by an Admin on the Payment Options settings page."
            >
              <SoaPaymentOptionsPreview options={paymentOptions} />
            </SoaSection>

            <SoaSection title="Summary">
              <SoaSummary />
            </SoaSection>
          </fieldset>

          {removeDialog}
          {quoteDialog}

          <SoaActionBar
            soaId={soaId}
            isDirty={form.formState.isDirty}
            isSubmitting={isSubmitting}
            createLabel="Create Statement"
            emailDefaults={emailDefaults}
            readOnly={readOnly}
            onPreview={preview}
            isPreviewing={isPreviewing}
          />
        </form>
      </Form>
    </SoaPaymentsProvider>
  );
}

function SoaPaymentOptionsPreview({ options }: { options: PaymentOptionForPdf[] }) {
  if (options.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No payment options are set up yet, so none will print.
      </p>
    );
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {options.map((option, index) => (
        <li key={index} className="rounded-lg border border-input bg-muted/30 p-3 text-sm">
          <p className="font-medium">{option.name}</p>
          {option.accountName ? <p>{option.accountName}</p> : null}
          {option.accountNumber ? <p className="tabular-nums">{option.accountNumber}</p> : null}
          {option.details ? (
            <p className="whitespace-pre-line text-muted-foreground">{option.details}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
