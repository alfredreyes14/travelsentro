-- One confirmed SOA per trip (B2C leads).
--
-- A confirmed SOA is a booking. A B2C lead's trip is one SOA, so a second
-- confirmed SOA for the same trip is a mistake (it would count the sale
-- twice). "Same trip" = same lead + same service + same package (or both
-- without one) + same departure date.
--
-- B2B leads (agencies) are left out on purpose: an agency can send two
-- separate groups on the same tour and date, each with its own SOA.
--
-- Checked only when something that could create a duplicate happens: an SOA
-- becomes confirmed, a confirmed SOA's lead / service / package / departure
-- changes, or a confirmed SOA is restored. So older duplicates (if any)
-- don't block unrelated edits like payments. SOAs without a lead or without
-- a departure date can't be matched to a trip and are not checked.
--
-- SECURITY DEFINER so the check sees every SOA and the lead's client type,
-- whatever the staff member's own permissions. It returns nothing but the
-- other SOA's number in the error.
--
-- Additive only.

create function public.statements_one_booking_per_trip()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other_no text;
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

create trigger statements_one_booking_per_trip
  before insert or update on public.statements
  for each row execute function public.statements_one_booking_per_trip();

create index statements_contact_trip_idx
  on public.statements (contact_id, travel_start)
  where status = 'confirmed' and deleted_at is null;
