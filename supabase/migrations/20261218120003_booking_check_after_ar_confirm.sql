-- The one-booking-per-trip check (20261217130000_one_booking_per_trip.sql)
-- now also covers SOAs confirmed by an AR.
--
-- An SOA is confirmed when its first AR is added (statements_set_paid,
-- 20261214130000_ar_confirms_soa.sql). Postgres runs a table's BEFORE
-- triggers in name order, and statements_one_booking_per_trip sorted
-- before statements_set_paid: it saw the SOA while still Issued, so an AR
-- could confirm a second SOA for the same trip unchecked. Since ARs are
-- now the only way to confirm an SOA, the check never ran in practice.
--
-- Renamed so it sorts after statements_set_paid and sees the final status.
-- An AR that would confirm a second booking for the same trip is now
-- refused (hint 'duplicate_booking'); staff add it to the existing booking
-- instead. SOAs that are already duplicates are left as they are: the
-- check runs only when something changes.

alter trigger statements_one_booking_per_trip on public.statements
  rename to statements_unique_trip_booking;
