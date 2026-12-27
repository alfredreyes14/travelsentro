-- Sales dashboard: the charts and the "Still owed" card follow the chosen
-- dates.
--
-- sales_trend_by_range() is sales_trend() for any date range, one row per
-- day, week (from Monday) or month. The first and last rows are cut to the
-- range, so the rows add up to the totals of sales_dashboard() for the same
-- dates. It also returns what is still owed today on the row's sales.
--
-- sales_trend() stays, so the version of the site that is live while this
-- runs keeps working.

create function public.sales_trend_by_range(p_from date, p_to date, p_bucket text)
returns table (
  bucket_start date,
  bucket_end date,
  bookings bigint,
  net_sales numeric,
  with_cost bigint,
  costs numeric,
  profit numeric,
  collected numeric,
  outstanding numeric,
  overdue numeric,
  overdue_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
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
    select g::date as b,
           greatest(g::date, p_from) as first_day,
           least((g + v_step)::date - 1, p_to) as last_day
    from generate_series(date_trunc(p_bucket, p_from::timestamp), p_to::timestamp, v_step) g
  ),
  sold as (
    select date_trunc(p_bucket, s.issue_date::timestamp)::date as b,
           count(*) as bookings,
           sum(s.total_amount - s.tax_amount) as net_sales,
           count(*) filter (where c.statement_id is not null) as with_cost,
           coalesce(sum(c.total_cost), 0) as costs,
           coalesce(sum(s.total_amount - s.tax_amount - c.total_cost)
             filter (where c.statement_id is not null), 0) as profit,
           sum(greatest(s.balance, 0)) as outstanding,
           coalesce(sum(greatest(s.balance, 0)) filter (where s.next_due_date < v_today), 0) as overdue,
           count(*) filter (where s.balance > 0 and s.next_due_date < v_today) as overdue_count
    from statements s
    left join statement_costs c on c.statement_id = s.id
    where s.deleted_at is null
      and s.status = 'confirmed'
      and s.issue_date between p_from and p_to
    group by 1
  ),
  cash as (
    select date_trunc(p_bucket, r.receipt_date::timestamp)::date as b,
           sum(r.amount) as collected
    from receipts r
    join statements s on s.id = r.statement_id
    where r.deleted_at is null
      and s.deleted_at is null
      and s.status = 'confirmed'
      and r.receipt_date between p_from and p_to
    group by 1
  )
  select buckets.first_day,
         buckets.last_day,
         coalesce(sold.bookings, 0),
         coalesce(sold.net_sales, 0),
         coalesce(sold.with_cost, 0),
         coalesce(sold.costs, 0),
         coalesce(sold.profit, 0),
         coalesce(cash.collected, 0),
         coalesce(sold.outstanding, 0),
         coalesce(sold.overdue, 0),
         coalesce(sold.overdue_count, 0)
  from buckets
  left join sold on sold.b = buckets.b
  left join cash on cash.b = buckets.b
  order by buckets.b;
end;
$$;

revoke execute on function public.sales_trend_by_range(date, date, text) from public, anon;
grant execute on function public.sales_trend_by_range(date, date, text) to authenticated, service_role;
