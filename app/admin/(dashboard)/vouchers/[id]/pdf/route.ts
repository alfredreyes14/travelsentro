import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { loadVoucherPdfData, renderVoucherPdf, voucherPdfFileName } from "@/lib/pdf/voucher-pdf";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/** One voucher on its design: opens in the browser, or downloads with ?download=1. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireModuleOrRedirect("vouchers");

  const { id } = await params;
  const download = new URL(request.url).searchParams.get("download") === "1";
  const supabase = await createClient();

  // A malformed id makes the query error; that is a 404 like any other miss.
  const { data: voucher, error } = await supabase
    .from("vouchers")
    .select("voucher_no, template_id")
    .eq("id", id)
    .maybeSingle();

  if (error || !voucher) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (!voucher.template_id) {
    return Response.json({ error: "This voucher has no design" }, { status: 404 });
  }

  let buffer: Buffer;
  let fileName: string;
  try {
    const data = await loadVoucherPdfData(supabase, [voucher]);
    if (data.vouchers.length === 0) {
      return Response.json({ error: "Design not found" }, { status: 404 });
    }
    buffer = await renderVoucherPdf(data);
    fileName = voucherPdfFileName(data.vouchers);
  } catch (err) {
    logError("Voucher PDF failed", err, { voucherNo: voucher.voucher_no });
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
