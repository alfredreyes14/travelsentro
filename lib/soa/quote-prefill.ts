import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { quoteRowToFormValues } from "@/lib/quotes/quote-row";
import { mapQuoteToSoa, type SoaQuotePrefill } from "@/lib/soa/quote-mapping";
import type { Database } from "@/types/database";
import { logError } from "@/lib/log";

/**
 * A quote's SOA fields, read as the signed-in user (RLS decides whether
 * they may see it). Null when the quote is gone, hidden, or malformed.
 */
export async function loadQuotePrefill(
  supabase: SupabaseClient<Database>,
  quoteId: string,
  pax?: number
): Promise<SoaQuotePrefill | null> {
  const { data, error } = await supabase
    .from("quotes")
    .select("*")
    .eq("id", quoteId)
    .maybeSingle();
  if (error) {
    logError("loadQuotePrefill failed", error);
    return null;
  }
  if (!data) return null;

  try {
    const values = quoteRowToFormValues(data);
    return mapQuoteToSoa(
      {
        title: values.title,
        customerName: data.customer_name,
        contactId: data.contact_id,
        source: data.source,
        sourcePackageId: data.source_package_id,
        pricePerPax: values.pricePerPax,
        durationLabel: values.durationLabel,
        remarks: data.remarks,
        travelDates: values.travelDates,
        inclusions: values.inclusions,
        exclusions: values.exclusions,
      },
      pax
    );
  } catch (err) {
    logError("loadQuotePrefill: malformed quote", err, { quoteId });
    return null;
  }
}
