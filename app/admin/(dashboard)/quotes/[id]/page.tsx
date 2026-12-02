import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { quoteRowToFormValues } from "@/lib/quotes/quote-row";
import { can } from "@/lib/auth/permissions";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/page-header";
import { PosterImportProvider } from "@/components/admin/poster-import-context";
import { QuoteForm } from "@/components/admin/quote-form";
import { logError } from "@/lib/log";

export const metadata: Metadata = {
  title: "Edit Quote | TravelSentro Admin",
};

export default async function EditQuotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const profile = await requireModuleOrRedirect("quotes");
  const canCreateSoa = can(profile, "soa", "create");

  const { id } = await params;
  const supabase = await createClient();

  const [quoteResult, contactsResult] = await Promise.all([
    supabase.from("quotes").select("*").eq("id", id).maybeSingle(),
    supabase.from("contacts").select("id, name, email, phone").order("name"),
  ]);

  if (quoteResult.error) logError("Failed to load quote", quoteResult.error);
  if (!quoteResult.data) notFound();
  if (contactsResult.error) logError("Failed to load contacts", contactsResult.error);

  const quote = quoteResult.data;
  // Throws on malformed stored jsonb -> the admin error boundary, never a
  // half-filled form (Review Focus #2).
  const defaultValues = quoteRowToFormValues(quote);

  return (
    // QuoteForm's useFormImport needs the provider even though nothing on
    // this page imports.
    <PosterImportProvider>
      <div className="flex flex-col gap-6">
        <PageHeader title={`Quote ${quote.quote_no}`} description={quote.title}>
          {canCreateSoa ? (
            <Button
              variant="outline"
              size="lg"
              nativeButton={false}
              render={<Link href={`/admin/soa/new?quoteId=${quote.id}`} />}
            >
              Create SOA from this quote
            </Button>
          ) : null}
        </PageHeader>

        <QuoteForm
          quoteId={quote.id}
          defaultValues={defaultValues}
          contacts={contactsResult.data ?? []}
        />
      </div>
    </PosterImportProvider>
  );
}
