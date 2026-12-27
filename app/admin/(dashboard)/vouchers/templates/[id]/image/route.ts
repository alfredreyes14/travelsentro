import { redirect } from "next/navigation";

import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { presignDownload } from "@/lib/storage/r2-private";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/**
 * A voucher design's front image, or its back with ?side=back, for the
 * admin preview. Designs are in the
 * private bucket, so this checks Vouchers View, then redirects to a link
 * that expires in 5 minutes (an image can be bigger than a function may
 * send back itself).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireModuleOrRedirect("vouchers");

  const { id } = await params;
  const isBack = new URL(request.url).searchParams.get("side") === "back";
  const supabase = await createClient();

  const { data: template, error } = await supabase
    .from("voucher_templates")
    .select("storage_key, content_type, back_storage_key, back_content_type")
    .eq("id", id)
    .maybeSingle();

  if (error || !template) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const key = isBack ? template.back_storage_key : template.storage_key;
  const contentType = isBack ? template.back_content_type : template.content_type;
  if (!key || !contentType) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  let url: string;
  try {
    url = await presignDownload(key, "inline", contentType);
  } catch (err) {
    logError("Voucher design link failed", err, { templateId: id });
    return Response.json({ error: "Failed to open design" }, { status: 500 });
  }

  // Outside the try: redirect() works by throwing.
  redirect(url);
}
