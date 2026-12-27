-- Sales dashboard: new leads per day, week (from Monday) or month, for the
-- "New leads and bookings" chart. Same rows as sales_trend_by_range() for the
-- same arguments, so the two line up.
--
-- A lead is a CRM contact, as in the conversion table of sales_dashboard().
-- It counts on the day the customer first reached out: their first inquiry if
-- that is older than the contact. Meta leads are saved some time after the
-- form was filled in, so counting by the save would show false peaks when old
-- leads are imported.

create function public.leads_trend_by_range(p_from date, p_to date, p_bucket text)
returns table (bucket_start date, leads bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_step interval;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100 then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  if p_bucket is null or p_bucket not in ('day', 'week', 'month') then
    raise exception 'invalid bucket' using errcode = '22023';
  end if;
  v_step := ('1 ' || p_bucket)::interval;

  return query
  with buckets as (
    select g::date as b
    from generate_series(date_trunc(p_bucket, p_from::timestamp), p_to::timestamp, v_step) g
  ),
  first_seen as (
    -- least() skips a null, so a contact without inquiries keeps its own date.
    select (least(c.created_at, min(i.created_at)) at time zone 'Asia/Manila')::date as d
    from contacts c
    left join inquiries i on i.contact_id = c.id
    group by c.id
  ),
  came_in as (
    select date_trunc(p_bucket, f.d::timestamp)::date as b, count(*) as leads
    from first_seen f
    where f.d between p_from and p_to
    group by 1
  )
  select greatest(buckets.b, p_from), coalesce(came_in.leads, 0)
  from buckets
  left join came_in on came_in.b = buckets.b
  order by buckets.b;
end;
$$;

revoke execute on function public.leads_trend_by_range(date, date, text) from public, anon;
grant execute on function public.leads_trend_by_range(date, date, text) to authenticated, service_role;
