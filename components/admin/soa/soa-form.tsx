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
} from "./soa-form-schema";
import {
  SoaDiscountsFields,
  SoaInstallmentsFields,
  SoaLineItemsFields,
  SoaPaymentsFields,
  SoaSummary,
  SoaTaxesFields,
} from "./soa-fields";
import { SoaReceiptButton, type SoaReceiptInfo } from "./soa-receipt-button";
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
  receipts,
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
  receipts?: SoaReceiptInfo;
}) {
  const canSave = useCan("soa", soaId ? "update" : "create");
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
            <SoaSection step={1} title="Customer">
              <SoaBillToFields
                contacts={contacts}
                quotes={quotes}
                existingTags={existingTags}
                canCreateContact={canCreateContact}
              />
            </SoaSection>

            <SoaSection
              step={2}
              title="Trip details"
              description="For sales reports. Travel dates also print on the SOA."
            >
              <SoaBookingFields packages={packages} />
            </SoaSection>

            <SoaSection step={3} title="Charges" description="What you're billing for.">
              <SoaLineItemsFields onRequestRemove={requestRemove} />
              <div className="flex flex-col gap-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Discounts, vouchers &amp; taxes</h3>
                <SoaDiscountsFields vouchers={vouchers} onRequestRemove={requestRemove} />
                <SoaTaxesFields taxes={taxes} />
              </div>
            </SoaSection>

            <SoaSection
              step={4}
              title="Payments"
              description="Use the date the customer actually paid."
            >
              <SoaPaymentsFields
                onRequestRemove={requestRemove}
                defaultDate={todayInManila}
                renderPaymentActions={
                  soaId && receipts
                    ? (paymentId) => (
                        <SoaReceiptButton
                          soaId={soaId}
                          paymentId={paymentId}
                          info={receipts}
                          isDirty={form.formState.isDirty}
                        />
                      )
                    : undefined
                }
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
              description="Printed at the bottom, e.g. bank / GCash details and payment terms."
            >
              <SoaRemarksField />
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

        <SoaActionBar
          soaId={soaId}
          isDirty={form.formState.isDirty}
          isSubmitting={isSubmitting}
          createLabel="Create Statement"
          emailDefaults={emailDefaults}
        />
      </form>
    </Form>
  );
}
