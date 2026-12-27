import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { loadVoucherPdfData, renderVoucherPdf, voucherPdfFileName } from "@/lib/pdf/voucher-pdf";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/**
 * A whole print run (vouchers generated together) as one PDF, in number
 * order: each voucher's front, then its back. Void and archived vouchers
 * are left out.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ batchId: string }> }
) {
  await requireModuleOrRedirect("vouchers");

  const { batchId } = await params;
  const download = new URL(request.url).searchParams.get("download") === "1";
  const supabase = await createClient();

  const { data: rows, error } = await supabase
    .from("vouchers")
    .select("voucher_no, template_id")
    .eq("batch_id", batchId)
    .neq("status", "void")
    .is("archived_at", null)
    .order("voucher_no");

  if (error || !rows?.length) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  let buffer: Buffer;
  let fileName: string;
  try {
    const data = await loadVoucherPdfData(supabase, rows);
    if (data.vouchers.length === 0) {
      return Response.json({ error: "Design not found" }, { status: 404 });
    }
    buffer = await renderVoucherPdf(data);
    fileName = voucherPdfFileName(data.vouchers);
  } catch (err) {
    logError("Voucher batch PDF failed", err, { batchId });
    return Response.json({ error: "Failed to generate PDF" }, { status: 500 });
  }

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
