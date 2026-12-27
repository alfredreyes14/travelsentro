import { formatSoaNo } from "@/lib/soa/soa-number";

/**
 * The one-booking-per-trip rule (20261217130000_one_booking_per_trip.sql;
 * an "Other" service is compared by its typed text, in any case):
 * a B2C lead can't have two confirmed SOAs for the same service, package
 * and departure date. The database refuses with hint 'duplicate_booking'
 * and the other SOA's number in `details`. An SOA is confirmed by saving
 * it as confirmed or by adding its first AR, so both are refused alike.
 *
 * `fix` tells staff what to do instead.
 */
export function duplicateBookingMessage(
  error: { hint?: string | null; details?: string | null } | null,
  fix: string
): string | null {
  if (error?.hint !== "duplicate_booking") return null;
  const other = error.details ? ` (${formatSoaNo(error.details)})` : "";
  return `This lead already has a confirmed booking for this trip${other}: same service, package and departure date. ${fix}`;
}
