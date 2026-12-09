import { requireModuleOrRedirect } from "@/lib/auth/dal";
import { fetchReceiptForPdf, renderReceiptPdf } from "@/lib/pdf/soa-pdf";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { logActivity } from "@/lib/privacy/activity";
import { formatReceiptNo } from "@/lib/receipts/receipt-number";

/** Opens an AR as a PDF in the browser (default) or downloads it (?download=1). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireModuleOrRedirect("soa");

  const { id } = await params;
  const download = new URL(request.url).searchParams.get("download") === "1";
  const supabase = await createClient();

  const receipt = await fetchReceiptForPdf(supabase, id);
  if (!receipt) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  await logActivity(supabase, "download_statement", receipt.contactId ? [receipt.contactId] : [], {
    statement_id: receipt.statementId,
    receipt_id: receipt.receiptId,
  });

  // Same logo as the public site header.
  const logoSrc = new URL("/logo.png", request.url).toString();

  let buffer: Buffer;
  try {
    buffer = await renderReceiptPdf(receipt, logoSrc);
  } catch (err) {
    logError("Receipt PDF failed", err, { receiptNo: receipt.receiptNo });
    return Response.json({ error: "Failed to generate PDF" }, { status: 500 });
  }

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${formatReceiptNo(receipt.receiptNo)}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
