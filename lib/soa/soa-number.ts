/**
 * How an SOA number is shown: the stored number (26-100001) with "SOA-" in
 * front, so it can't be mistaken for an AR number (same shape).
 */
export function formatSoaNo(soaNo: string): string {
  return `SOA-${soaNo}`;
}
