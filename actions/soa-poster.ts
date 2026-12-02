"use server";

import { requireModule } from "@/lib/auth/dal";
import type { ActionResult } from "@/lib/action-result";
import { extractPosterData } from "@/lib/packages/extract-poster";
import type { SoaLineItem } from "@/components/admin/soa/soa-form-schema";
import { mapPosterToSoaLineItems, posterDescription } from "@/lib/soa/poster-mapping";

export type SoaPosterResult = ActionResult & {
  lineItems?: SoaLineItem[];
  /** The flyer's title (with duration), for the SOA's description. */
  description?: string;
};

/**
 * Reads a flyer image into SOA line items (inclusions and exclusions).
 * Writes nothing -- the items go into the in-memory form and are saved
 * through createSoa / updateSoa.
 */
export async function extractSoaLineItemsFromPoster(input: {
  base64: string;
  mimeType: string;
}): Promise<SoaPosterResult> {
  await requireModule("soa", ["create", "update"]);

  const extracted = await extractPosterData({ ...input, destinationNames: [] });
  if (!extracted.ok) return extracted;

  return {
    ok: true,
    lineItems: mapPosterToSoaLineItems(extracted.data),
    description: posterDescription(extracted.data),
  };
}
