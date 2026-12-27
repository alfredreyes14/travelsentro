-- One confirmed SOA per trip: "Other" services are compared by their text.
--
-- statements_one_booking_per_trip(), unchanged from 20261217130000 except
-- that "same service" now includes statements.service_other, ignoring
-- upper/lower case and extra spaces. A Dummy Ticket and Travel Insurance
-- for the same lead and date are two bookings; two Dummy Tickets are still
-- refused. The trigger (statements_unique_trip_booking) stays as it is.

create or replace function public.statements_one_booking_per_trip()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other_no text;
  -- What was typed for an "Other" service, ignoring case and extra spaces.
  v_service_other text := lower(btrim(regexp_replace(new.service_other, '\s+', ' ', 'g')));
begin
  if new.status <> 'confirmed'
     or new.deleted_at is not null
     or new.contact_id is null
     or new.travel_start is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = 'confirmed'
     and old.deleted_at is null
     and new.contact_id is not distinct from old.contact_id
     and new.service_type is not distinct from old.service_type
     and v_service_other is not distinct from
         lower(btrim(regexp_replace(old.service_other, '\s+', ' ', 'g')))
     and new.package_id is not distinct from old.package_id
     and new.travel_start is not distinct from old.travel_start then
    return new;
  end if;

  if not exists (
    select 1 from contacts c where c.id = new.contact_id and c.client_type = 'b2c'
  ) then
    return new;
  end if;

  -- Two confirms for the same lead at the same moment wait for each other.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || new.contact_id::text, 0));

  select s.soa_no into v_other_no
  from statements s
  where s.id <> new.id
    and s.contact_id = new.contact_id
    and s.status = 'confirmed'
    and s.deleted_at is null
    and s.travel_start = new.travel_start
    and s.service_type is not distinct from new.service_type
    and lower(btrim(regexp_replace(s.service_other, '\s+', ' ', 'g')))
        is not distinct from v_service_other
    and s.package_id is not distinct from new.package_id
  limit 1;

  if v_other_no is not null then
    raise exception 'this lead already has a confirmed booking for this trip'
      using errcode = '23505', hint = 'duplicate_booking', detail = v_other_no;
  end if;

  return new;
end;
$$;

revoke execute on function public.statements_one_booking_per_trip() from public, anon;
