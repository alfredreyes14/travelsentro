import { redirect } from "next/navigation";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { presignDownload } from "@/lib/storage/r2-private";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/**
 * A voucher design's image, for the admin preview. Designs are in the
 * private bucket, so this checks Vouchers View, then redirects to a link
 * that expires in 5 minutes (an image can be bigger than a function may
 * send back itself).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireModuleOrRedirect("vouchers");

  const { id } = await params;
  const supabase = await createClient();

  const { data: template, error } = await supabase
    .from("voucher_templates")
    .select("storage_key, content_type")
    .eq("id", id)
    .maybeSingle();

  if (error || !template) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  let url: string;
  try {
    url = await presignDownload(template.storage_key, "inline", template.content_type);
  } catch (err) {
    logError("Voucher design link failed", err, { templateId: id });
    return Response.json({ error: "Failed to open design" }, { status: 500 });
  }

  // Outside the try: redirect() works by throwing.
  redirect(url);
}
