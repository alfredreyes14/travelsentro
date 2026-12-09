import Link from "next/link";
import { format, parseISO } from "date-fns";

import { BalanceCell } from "@/components/admin/soa/soa-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Booking } from "@/lib/crm/bookings";
import { formatPeso } from "@/lib/soa/totals";
import { formatSoaNo } from "@/lib/soa/soa-number";

function travelDates(start: string | null, end: string | null): string {
  if (!start) return "No departure date";
  const from = format(parseISO(start), "MMM d, yyyy");
  if (!end || end === start) return from;
  return `${from} – ${format(parseISO(end), "MMM d, yyyy")}`;
}

/**
 * A lead's bookings: their confirmed SOAs. Read-only; confirming,
 * cancelling and payments happen on the SOA. Rendered only for viewers
 * with SOA View (the page decides).
 */
export function ContactBookingsCard({ bookings }: { bookings: Booking[] }) {
  const total = bookings.reduce((sum, b) => sum + b.total, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bookings</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {bookings.length === 0 ? (
          <p className="text-muted-foreground">
            No bookings yet. A booking appears here when one of this lead&apos;s SOAs is confirmed.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                {bookings.length} {bookings.length === 1 ? "booking" : "bookings"}
              </span>
              <span>
                Total booked <span className="font-semibold tabular-nums">{formatPeso(total)}</span>
              </span>
            </div>
            <ul className="flex flex-col divide-y divide-border" aria-label="Bookings">
              {bookings.map((booking) => (
                <li key={booking.soaId} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{booking.title}</span>
                    <span className="text-muted-foreground">
                      {travelDates(booking.travelStart, booking.travelEnd)}
                      {booking.pax ? ` · ${booking.pax} pax` : ""}
                      {booking.serviceLabel && booking.serviceLabel !== booking.title
                        ? ` · ${booking.serviceLabel}`
                        : ""}
                    </span>
                  </div>
                  {booking.upcoming ? <Badge variant="secondary">Upcoming</Badge> : null}
                  <span className="ml-auto tabular-nums">{formatPeso(booking.total)}</span>
                  <span className="tabular-nums">
                    <BalanceCell balance={booking.balance} />
                  </span>
                  <Link
                    href={`/admin/soa/${booking.soaId}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {formatSoaNo(booking.soaNo)}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
