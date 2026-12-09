import { SERVICE_KEYS, SERVICE_LABELS, type ServiceKey } from "@/lib/crm/services";

/**
 * A lead's bookings are their confirmed SOAs: no separate bookings table.
 * One trip = one confirmed SOA for B2C leads (database rule,
 * 20261212120000_one_booking_per_trip.sql).
 */
export type Booking = {
  soaId: string;
  soaNo: string;
  /** The package name, else the service, else "Booking". */
  title: string;
  serviceLabel: string | null;
  travelStart: string | null;
  travelEnd: string | null;
  pax: number | null;
  total: number;
  balance: number;
  upcoming: boolean;
};

export type BookingSourceRow = {
  id: string;
  soa_no: string;
  status: string;
  service_type: string | null;
  travel_start: string | null;
  travel_end: string | null;
  pax: number | null;
  total_amount: number | string;
  balance: number | string | null;
  /** A to-one embed; typed as a list when the select isn't fully typed. */
  packages: { name: string } | { name: string }[] | null;
};

function packageName(value: BookingSourceRow["packages"]): string | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row?.name ?? null;
}

function serviceLabel(value: string | null): string | null {
  return value && (SERVICE_KEYS as readonly string[]).includes(value)
    ? SERVICE_LABELS[value as ServiceKey]
    : null;
}

/**
 * Confirmed SOAs only, as bookings. Upcoming trips first (soonest first),
 * then past trips (latest first), then ones without a departure date.
 * `today` is YYYY-MM-DD in Manila.
 */
export function toBookings(rows: BookingSourceRow[], today: string): Booking[] {
  const bookings = rows
    .filter((row) => row.status === "confirmed")
    .map((row): Booking => {
      const label = serviceLabel(row.service_type);
      return {
        soaId: row.id,
        soaNo: row.soa_no,
        title: packageName(row.packages) ?? label ?? "Booking",
        serviceLabel: label,
        travelStart: row.travel_start,
        travelEnd: row.travel_end,
        pax: row.pax,
        total: Number(row.total_amount),
        balance: Number(row.balance ?? 0),
        upcoming: row.travel_start !== null && (row.travel_end ?? row.travel_start) >= today,
      };
    });

  const rank = (b: Booking) => (b.travelStart === null ? 2 : b.upcoming ? 0 : 1);
  return bookings.sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (a.travelStart === null || b.travelStart === null) return 0;
    return a.upcoming
      ? a.travelStart.localeCompare(b.travelStart)
      : b.travelStart.localeCompare(a.travelStart);
  });
}
