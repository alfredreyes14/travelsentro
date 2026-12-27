import type { SoaLineItem } from "@/components/admin/soa/soa-form-schema";
import type { ServiceKey } from "@/lib/crm/services";
import { withDefaultExclusion } from "@/lib/soa/default-exclusion";

/** The parts of a quote an SOA is filled in from. */
export type QuoteForSoa = {
  title: string;
  customerName: string | null;
  contactId: string | null;
  source: string;
  sourcePackageId: string | null;
  pricePerPax: number;
  durationLabel: string;
  remarks: string | null;
  travelDates: Array<{ dateFrom: string; dateTo: string; additionalFee?: number }>;
  inclusions: Array<{ label: string }>;
  exclusions: Array<{ label: string }>;
};

/** What linking a quote fills in on an SOA. Blank fields are left alone. */
export type SoaQuotePrefill = {
  description: string;
  billToName: string;
  contactId: string;
  travelStart: string;
  travelEnd: string;
  packageId: string;
  serviceType: ServiceKey | "";
  remarks: string;
  lineItems: SoaLineItem[];
};

const clean = (text: string | null | undefined) => (text ?? "").trim();

/**
 * Quote -> SOA fields. Pure: no I/O.
 *
 * Line items:
 *   Inclusions: <title> – package price, pax x price per pax (priced,
 *               unit "Pax"); an additional-fee line when the one travel
 *               date has a fee; then each inclusion, unpriced.
 *   Exclusions: each exclusion, not added to the total (staff switch on
 *               "Add to total" for the ones the agency collects), closed by
 *               the default exclusion.
 *
 * Travel dates fill in only when the quote has exactly one date range;
 * with several, staff pick the customer's dates themselves. The quote's
 * "discount" is display-only (a struck-through original price), so it is
 * not carried over as a discount.
 */
export function mapQuoteToSoa(quote: QuoteForSoa, pax?: number): SoaQuotePrefill {
  const quantity = typeof pax === "number" && Number.isFinite(pax) && pax > 0 ? pax : 1;
  const title = clean(quote.title) || "Tour package";
  const duration = clean(quote.durationLabel);
  const description =
    duration && !title.toLowerCase().includes(duration.toLowerCase())
      ? `${title} (${duration})`
      : title;

  const onlyDate = quote.travelDates.length === 1 ? quote.travelDates[0] : null;
  const inclusions = quote.inclusions.map((i) => clean(i.label)).filter(Boolean);
  const exclusions = quote.exclusions.map((i) => clean(i.label)).filter(Boolean);

  const lineItems: SoaLineItem[] = [
    {
      section: "inclusion",
      kind: "item",
      description: `${description} – package price`,
      priced: true,
      quantity,
      unitPrice: quote.pricePerPax,
      unitLabel: "Pax",
    },
  ];
  if (onlyDate?.additionalFee) {
    lineItems.push({
      section: "inclusion",
      kind: "item",
      description: "Additional fee for the travel dates",
      priced: true,
      quantity,
      unitPrice: onlyDate.additionalFee,
      unitLabel: "Pax",
    });
  }
  for (const text of inclusions) {
    lineItems.push({ section: "inclusion", kind: "item", description: text, priced: false });
  }
  for (const text of exclusions) {
    lineItems.push({ section: "exclusion", kind: "item", description: text, priced: false });
  }

  return {
    description,
    billToName: clean(quote.customerName),
    contactId: quote.contactId ?? "",
    travelStart: onlyDate?.dateFrom ?? "",
    travelEnd: onlyDate?.dateTo ?? "",
    packageId: quote.sourcePackageId ?? "",
    serviceType: quote.source === "package" && quote.sourcePackageId ? "tour_package" : "",
    remarks: clean(quote.remarks),
    lineItems: withDefaultExclusion(lineItems),
  };
}
