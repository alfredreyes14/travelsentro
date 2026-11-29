import { redirect } from "next/navigation";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { contentDisposition } from "@/lib/crm/documents";
import { presignDownload } from "@/lib/storage/r2-private";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { logActivity } from "@/lib/privacy/activity";

/**
 * Opens one contact document. The file lives in a private bucket, so this
 * requires Leads View (the same rule as the contact itself), finds the document through the
 * caller's own Supabase client so RLS applies, and redirects to a link
 * that expires in 5 minutes. A logged-out visitor is sent to the login page.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> }
) {
  await requireModuleOrRedirect("leads");

  const { id, documentId } = await params;
  const supabase = await createClient();

  // A malformed id makes the query error; that is a 404 like any other miss.
  const { data: document, error } = await supabase
    .from("contact_documents")
    .select("storage_key, file_name, content_type")
    .eq("id", documentId)
    .eq("contact_id", id)
    .maybeSingle();

  if (error || !document) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  await logActivity(supabase, "download_document", [id], { document_id: documentId });

  let url: string;
  try {
    url = await presignDownload(
      document.storage_key,
      contentDisposition(document.file_name),
      document.content_type
    );
  } catch (err) {
    logError("Document link failed", err, { documentId });
    return Response.json({ error: "Failed to open document" }, { status: 500 });
  }

  // Outside the try: redirect() works by throwing.
  redirect(url);
}
