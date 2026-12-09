/**
 * How an AR number is shown: the stored number (26-100001) with "AR-" in
 * front, so it can't be mistaken for an SOA number (same shape). Without a
 * number (not known yet), just "Receipt".
 */
export function formatReceiptNo(receiptNo: string | null | undefined): string {
  return receiptNo ? `AR-${receiptNo}` : "Receipt";
}
