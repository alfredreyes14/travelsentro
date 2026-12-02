"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { createSoa, updateSoa } from "@/actions/soa";
import {
  emptySoaValues,
  soaFormSchema,
  todayInManila,
  type SoaFormValues,
  type SoaPayment,
} from "./soa-form-schema";
import {
  SoaDiscountsFields,
  SoaInstallmentsFields,
  SoaLineItemsFields,
  SoaPaymentsProvider,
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

  const form = useForm<SoaFormValues>({
    resolver: zodResolver(soaFormSchema),
    defaultValues: defaultValues ?? emptySoaValues(),
  });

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
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
            <fieldset disabled={!canSave} className="flex min-w-0 flex-col gap-6">
              {canSave ? <SoaPosterImportCard /> : null}

              <SoaSection step={1} title="Customer">
                <SoaBillToFields
                  contacts={contacts}
                  quotes={quotes}
                  existingTags={existingTags}
                  canCreateContact={canCreateContact}
                  onQuoteLinked={applyQuote}
                />
              </SoaSection>

              <SoaSection
                step={2}
                title="Trip details"
                description="For sales reports. Travel dates also print on the SOA."
              >
                <SoaBookingFields packages={packages} />
              </SoaSection>

              <SoaSection
                step={3}
                title="Charges"
                description="Switch on Inclusion for what the package covers; leave it off for exclusions. Only lines with a price add to the total."
              >
                <SoaLineItemsFields onRequestRemove={requestRemove} />
                <div className="flex flex-col gap-3 border-t pt-4">
                  <h3 className="text-sm font-semibold">Discounts, vouchers &amp; taxes</h3>
                  <SoaDiscountsFields vouchers={vouchers} onRequestRemove={requestRemove} />
                  <SoaTaxesFields taxes={taxes} />
                  <SoaServiceChargeField />
                </div>
              </SoaSection>

              <SoaSection
                step={4}
                title="Payments"
                description="Payments are Acknowledgement Receipts, deducted from the total."
              >
                <SoaReceiptsSection
                  soaId={soaId}
                  payments={payments}
                  linkable={linkableReceipts}
                  readOnly={readOnly}
                />
                <div className="border-t pt-4">
                  <SoaInstallmentsFields
                    onRequestRemove={requestRemove}
                    defaultDate={todayInManila}
                  />
                </div>
              </SoaSection>

              <SoaSection
                step={5}
                title="Remarks (optional)"
                description="Printed at the bottom, e.g. payment terms."
              >
                <SoaRemarksField />
                <div className="flex flex-col gap-2 border-t pt-4">
                  <h3 className="text-sm font-semibold">Payment options (printed while there&apos;s a balance)</h3>
                  <SoaPaymentOptionsPreview options={paymentOptions} />
                </div>
              </SoaSection>
            </fieldset>

            {/* Always in view on wide screens, so the balance updates beside what's typed. */}
            <aside className="xl:sticky xl:top-6">
              <SoaSection title="Summary">
                <SoaSummary />
              </SoaSection>
            </aside>
          </div>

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
        None set up yet. An Admin adds them on the Payment Options page.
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
