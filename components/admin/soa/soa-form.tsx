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
  SoaSummary,
  SoaTaxesFields,
} from "./soa-fields";
import { SoaReceiptsSection } from "./soa-receipts-section";
import type { LinkableReceipt } from "@/lib/receipts/receipt-options";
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
}) {
  const canSave = useCan("soa", soaId ? "update" : "create") && !readOnly;
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const form = useForm<SoaFormValues>({
    resolver: zodResolver(soaFormSchema),
    defaultValues: defaultValues ?? emptySoaValues(),
  });

  const { requestRemove, dialog: removeDialog } = useRemoveConfirmation("statement");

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
            <SoaSection title="Bill to">
              <SoaBillToFields
                contacts={contacts}
                quotes={quotes}
                existingTags={existingTags}
                canCreateContact={canCreateContact}
              />
            </SoaSection>

            <SoaSection
              title="Booking details"
              description="For the sales dashboard. Travel dates also print on the SOA."
            >
              <SoaBookingFields packages={packages} />
            </SoaSection>

            <SoaSection title="Line items" description="Add anything you're billing for.">
              <SoaLineItemsFields onRequestRemove={requestRemove} />
            </SoaSection>

            <SoaSection
              title="Discounts & vouchers"
              description="Percent discounts are taken from the subtotal. Discounts never bring the total below ₱0."
            >
              <SoaDiscountsFields vouchers={vouchers} onRequestRemove={requestRemove} />
            </SoaSection>

            <SoaSection
              title="Taxes"
              description="Prices are tax-exclusive: a ticked tax is added on top of the amount after discounts."
            >
              <SoaTaxesFields taxes={taxes} />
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
              title="Installments (optional)"
              description="Split the total into scheduled payments. Receipts are applied to the earliest installment first."
            >
              <SoaInstallmentsFields onRequestRemove={requestRemove} defaultDate={todayInManila} />
            </SoaSection>

            <SoaSection
              title="Remarks"
              description="e.g. bank / GCash details and payment terms. Printed at the bottom."
            >
              <SoaRemarksField />
            </SoaSection>

            <SoaSection title="Summary">
              <SoaSummary />
            </SoaSection>
          </fieldset>

          {removeDialog}

          <SoaActionBar
            soaId={soaId}
            isDirty={form.formState.isDirty}
            isSubmitting={isSubmitting}
            createLabel="Create Statement"
            emailDefaults={emailDefaults}
            readOnly={readOnly}
          />
        </form>
      </Form>
    </SoaPaymentsProvider>
  );
}
