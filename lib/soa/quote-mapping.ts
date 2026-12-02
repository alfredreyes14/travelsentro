import type { SoaLineItem } from "@/components/admin/soa/soa-form-schema";
import type { ServiceKey } from "@/lib/crm/services";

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
 * Line items follow a billing statement's layout:
 *   INCLUSIONS:            (heading)
 *   <title> – package      pax x price per pax   (priced, unit "Pax")
 *   Additional fee ...     pax x fee             (only if the one travel date has a fee)
 *   *<each inclusion>      (text)
 *   EXCLUSIONS:            (heading)
 *   *<each exclusion>      (text -- add a price by switching it to a priced item)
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

  const lineItems: SoaLineItem[] = [];
  if (inclusions.length > 0) {
    lineItems.push({ kind: "heading", description: "INCLUSIONS:" });
  }
  lineItems.push({
    kind: "item",
    description: `${description} – package price`,
    quantity,
    unitPrice: quote.pricePerPax,
    unitLabel: "Pax",
  });
  if (onlyDate?.additionalFee) {
    lineItems.push({
      kind: "item",
      description: "Additional fee for the travel dates",
      quantity,
      unitPrice: onlyDate.additionalFee,
      unitLabel: "Pax",
    });
  }
  for (const text of inclusions) lineItems.push({ kind: "text", description: `*${text}` });
  if (exclusions.length > 0) {
    lineItems.push({ kind: "heading", description: "EXCLUSIONS:" });
    for (const text of exclusions) lineItems.push({ kind: "text", description: `*${text}` });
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
    lineItems,
  };
}
