import type { Metadata } from "next";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadSoaFormOptions } from "@/lib/soa/soa-options";
import { loadQuotePrefill } from "@/lib/soa/quote-prefill";
import { PageHeader } from "@/components/admin/page-header";
import { PreviousSoaForm } from "@/components/admin/soa/previous-soa-form";
import { SoaForm } from "@/components/admin/soa/soa-form";
import {
  emptyPreviousSoaValues,
  emptySoaValues,
} from "@/components/admin/soa/soa-form-schema";

export const metadata: Metadata = {
  title: "New SOA | TravelSentro Admin",
};

// extractSoaLineItemsFromPoster inherits this page's segment config; same
// 2-minute cap as the quote page (60s client timeout + 1 retry).
export const maxDuration = 120;

/**
 * ?kind=previous opens the "previous SOA" form; ?contactId= presets the
 * linked contact (used by the contact page's buttons); ?quoteId= links a
 * quote and fills the SOA in from it (used by the quote page's button).
 */
export default async function NewSoaPage({
  searchParams,
}: {
  searchParams: Promise<{ contactId?: string; kind?: string; quoteId?: string }>;
}) {
  const profile = await requireModuleOrRedirect("soa", "create");
  const { contactId, kind, quoteId } = await searchParams;
  const isPrevious = kind === "previous";

  const supabase = await createClient();
  const {
    contacts,
    vouchers,
    quotes,
    packages,
    taxes,
    fees,
    paymentTerms,
    paymentOptions,
    existingTags,
  } = await loadSoaFormOptions(supabase);
  const defaultTaxes = taxes
    .filter((tax) => tax.defaultOn)
    .map((tax) => ({ taxId: tax.id, name: tax.name, rate: tax.rate }));
  const defaultFees = fees
    .filter((fee) => fee.defaultOn)
    .map((fee) => ({ feeId: fee.id, name: fee.name, type: fee.type, value: fee.value }));
  const defaultTerms = paymentTerms.find((term) => term.isDefault);
  const canCreateContact = can(profile, "leads", "create");

  // Only a quote the user can see is linked.
  const presetQuote =
    !isPrevious && quoteId ? quotes.find((q) => q.id === quoteId) : undefined;
  const quotePrefill = presetQuote ? await loadQuotePrefill(supabase, presetQuote.id) : null;

  // Only a contact that really exists is preset. A linked quote's own
  // contact is used when no contact was asked for.
  const presetContactId = contactId || quotePrefill?.contactId;
  const preset = presetContactId
    ? contacts.find((c) => c.id === presetContactId)
    : undefined;
  const presetFields = preset
    ? {
        contactId: preset.id,
        billToName: preset.name,
        billToDetails: [preset.email, preset.phone].filter(Boolean).join("\n"),
      }
    : {};
  const quoteFields = quotePrefill
    ? {
        quoteId: presetQuote!.id,
        description: quotePrefill.description,
        travelStart: quotePrefill.travelStart,
        travelEnd: quotePrefill.travelEnd,
        packageId: quotePrefill.packageId,
        serviceType: quotePrefill.serviceType,
        remarks: quotePrefill.remarks,
        lineItems: quotePrefill.lineItems,
        ...(preset ? {} : { billToName: quotePrefill.billToName }),
      }
    : {};

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={isPrevious ? "Add Previous SOA" : "New Statement of Account"}
        description={
          isPrevious
            ? "Record an SOA issued before this system so its amount is on file. Attach the original if you have it."
            : "Add line items, discounts and vouchers — the totals update as you type. Payments are recorded as receipts once the statement is created."
        }
      />

      {isPrevious ? (
        <PreviousSoaForm
          contacts={contacts}
          quotes={quotes}
          packages={packages}
          existingTags={existingTags}
          canCreateContact={canCreateContact}
          defaultValues={{ ...emptyPreviousSoaValues(), ...presetFields }}
        />
      ) : (
        <SoaForm
          contacts={contacts}
          quotes={quotes}
          vouchers={vouchers}
          packages={packages}
          taxes={taxes}
          fees={fees}
          paymentTerms={paymentTerms}
          paymentOptions={paymentOptions}
          existingTags={existingTags}
          canCreateContact={canCreateContact}
          defaultValues={{
            ...emptySoaValues(defaultTaxes, defaultFees, defaultTerms),
            ...presetFields,
            ...quoteFields,
          }}
        />
      )}
    </div>
  );
}
