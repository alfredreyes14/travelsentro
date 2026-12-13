import { z } from "zod";

import { getProfile } from "@/lib/auth/dal";
import { can } from "@/lib/auth/permissions";
import { soaFormSchemaFor } from "@/components/admin/soa/soa-form-schema";
import { sumCents } from "@/lib/soa/totals";
import { fetchSoaForPdf, renderSoaPdf } from "@/lib/pdf/soa-pdf";
import { loadActivePaymentOptions } from "@/lib/payment-options/load";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

const bodySchema = z.object({
  soaId: z.uuid().optional(),
  values: z.unknown(),
});

/**
 * The SOA PDF from the form as it is now, before saving. Nothing is
 * written. Marked "PREVIEW – NOT SAVED". For a saved SOA its number, status
 * and linked ARs come from the database; for a new one there are none yet.
 */
export async function POST(request: Request) {
  const profile = await getProfile();
  if (!can(profile, "soa", ["create", "update"])) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  const supabase = await createClient();
  const saved = body.soaId ? await fetchSoaForPdf(supabase, body.soaId) : null;
  if (body.soaId && !saved) {
    return Response.json({ error: "That statement no longer exists." }, { status: 404 });
  }
  // The schedule is checked against what the SOA's ARs already paid.
  const totalPaid = sumCents((saved?.payments ?? []).map((p) => p.amount)) / 100;
  const parsed = soaFormSchemaFor(totalPaid).safeParse(body.values);
  if (!parsed.success) {
    return Response.json(
      { error: "Some fields are invalid. Please fix them and try again." },
      { status: 400 }
    );
  }
  const values = parsed.data;

  const [quote, paymentOptions] = await Promise.all([
    values.quoteId && z.uuid().safeParse(values.quoteId).success
      ? supabase.from("quotes").select("quote_no").eq("id", values.quoteId).maybeSingle()
      : Promise.resolve(null),
    loadActivePaymentOptions(supabase),
  ]);

  // Same logo as the public site header.
  const logoSrc = new URL("/logo.png", request.url).toString();

  try {
    const buffer = await renderSoaPdf(
      {
        soaNo: saved?.soa_no ?? "Not saved yet",
        quoteNo: quote?.data?.quote_no ?? null,
        values: { ...values, payments: saved?.payments ?? [] },
        cancelled: saved?.status === "cancelled",
        paymentOptions,
        preview: true,
      },
      logoSrc
    );
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="SOA-preview.pdf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    logError("SOA preview failed", err);
    return Response.json({ error: "Failed to generate the preview" }, { status: 500 });
  }
}
