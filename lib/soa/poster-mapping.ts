import type { SoaLineItem } from "@/components/admin/soa/soa-form-schema";
import type { PosterExtraction } from "@/lib/packages/poster-prompt";

function clean(text: string | null | undefined): string {
  return (text ?? "").trim();
}

/**
 * Flyer -> SOA line items: the package at its per-pax price as a priced
 * inclusion (price left blank when the flyer doesn't print one), each
 * inclusion as an unpriced inclusion, and each exclusion as an exclusion
 * not added to the total. Pure: no I/O. Returns [] when the flyer yields
 * nothing usable.
 */
export function mapPosterToSoaLineItems(raw: PosterExtraction): SoaLineItem[] {
  const inclusions = raw.inclusions.map(clean).filter(Boolean);
  const exclusions = raw.exclusions.map(clean).filter(Boolean);
  const description = posterDescription(raw);
  const price =
    raw.pricePerPax !== null && Number.isFinite(raw.pricePerPax) && raw.pricePerPax >= 0
      ? Math.round(raw.pricePerPax * 100) / 100
      : undefined;

  const items: SoaLineItem[] = [];

  if (description || price !== undefined || inclusions.length || exclusions.length) {
    items.push({
      section: "inclusion",
      kind: "item",
      description: description || "Tour package",
      priced: true,
      quantity: 1,
      unitPrice: price,
      unitLabel: "",
    });
  }
  for (const text of inclusions) {
    items.push({ section: "inclusion", kind: "item", description: text, priced: false });
  }
  for (const text of exclusions) {
    items.push({ section: "exclusion", kind: "item", description: text, priced: false });
  }
  return items;
}

/** "Boracay Escape (3D2N)" -- the flyer's title with its duration, or "". */
export function posterDescription(raw: PosterExtraction): string {
  const name = clean(raw.name);
  const duration = clean(raw.durationLabel);
  if (!name) return "";
  return duration && !name.toLowerCase().includes(duration.toLowerCase())
    ? `${name} (${duration})`
    : name;
}

/** A row the admin hasn't touched: the blank starter row of a new SOA. */
export function isBlankSoaLineItem(item: Partial<SoaLineItem> | undefined): boolean {
  if (!item) return true;
  const price: unknown = item.unitPrice;
  return (
    !clean(item.description) &&
    (price === undefined || price === null || (typeof price === "number" && !Number.isFinite(price)))
  );
}
