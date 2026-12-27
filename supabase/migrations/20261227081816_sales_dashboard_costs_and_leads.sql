-- Sales dashboard: costs per month, sales without a package named by their
-- service, and leads that booked in the period.
--
-- (1) sales_dashboard(), unchanged from 20261208120000 except:
--     * by_package: a sale without a package is grouped by its service
--       instead of all such sales sharing one "No package" row. Each row
--       has a kind: 'package' (label is the package name) or 'service'
--       (label is the service key, 'unspecified' when not set), so a
--       package never merges with a service of the same name,
--     * lead_conversion: also covers leads that came in before the period
--       but have a confirmed SOA dated in it. They were missing altogether,
--       so e.g. an older Meta lead who booked this month never showed as
--       booked. "converted" keeps its rule (a confirmed SOA, any date).
-- (2) sales_trend() also returns costs: the supplier costs of the month's
--     confirmed SOAs that have costs entered (the same SOAs as profit).
--     A new return column needs a drop, so its grants are set again.

-- ============================================================================
-- (1) sales_dashboard()
-- ============================================================================

create or replace function public.sales_dashboard(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_result jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'invalid range' using errcode = '22023';
  end if;

  with live_statements as (
    select * from statements where deleted_at is null
  ),
  live_receipts as (
    select * from receipts where deleted_at is null
  ),
  sales as (
    select s.*,
           s.total_amount - s.tax_amount as net_amount,
           c.total_cost,
           c.statement_id is not null as has_cost,
           public.contact_lead_source(s.contact_id) as lead_source
    from live_statements s
    left join statement_costs c on c.statement_id = s.id
    where s.status = 'confirmed'
  ),
  in_range as (
    select * from sales where issue_date between p_from and p_to
  ),
  paid as (
    select s.status, r.amount
    from live_receipts r
    join live_statements s on s.id = r.statement_id
    where r.receipt_date between p_from and p_to
  )
  select jsonb_build_object(
    'sales', (
      select jsonb_build_object(
        'bookings', count(*),
        'pax', coalesce(sum(pax), 0),
        'subtotal', coalesce(sum(subtotal_amount), 0),
        'discounts', coalesce(sum(discount_amount), 0),
        'net_sales', coalesce(sum(net_amount), 0),
        'taxes', coalesce(sum(tax_amount), 0),
        'gross_total', coalesce(sum(total_amount), 0),
        'with_cost', count(*) filter (where has_cost),
        'net_sales_with_cost', coalesce(sum(net_amount) filter (where has_cost), 0),
        'costs', coalesce(sum(total_cost) filter (where has_cost), 0),
        'profit', coalesce(sum(net_amount - total_cost) filter (where has_cost), 0)
      )
      from in_range
    ),
    'collected', (
      select jsonb_build_object(
        'confirmed', coalesce(sum(amount) filter (where status = 'confirmed'), 0),
        'unconfirmed', coalesce(sum(amount) filter (where status = 'issued'), 0),
        'cancelled', coalesce(sum(amount) filter (where status = 'cancelled'), 0)
      )
      from paid
    ),
    'receivables', (
      select jsonb_build_object(
        'outstanding', coalesce(sum(greatest(balance, 0)), 0),
        'overdue', coalesce(sum(greatest(balance, 0)) filter (
          where next_due_date is not null and next_due_date < v_today), 0),
        'overdue_count', count(*) filter (
          where balance > 0 and next_due_date is not null and next_due_date < v_today),
        'overpaid', coalesce(sum(greatest(-balance, 0)), 0)
      )
      from sales
    ),
    'pipeline', (
      select jsonb_build_object(
        'issued_count', count(*) filter (where status = 'issued'),
        'issued_total', coalesce(sum(total_amount) filter (where status = 'issued'), 0),
        'cancelled_count', count(*) filter (where status = 'cancelled'),
        'cancelled_total', coalesce(sum(total_amount) filter (where status = 'cancelled'), 0)
      )
      from live_statements
      where issue_date between p_from and p_to
    ),
    'by_service', coalesce((
      select jsonb_agg(row_to_json(t) order by t.net_sales desc)
      from (
        select coalesce(service_type, 'unspecified') as key,
               count(*) as bookings,
               sum(net_amount) as net_sales,
               count(*) filter (where has_cost) as with_cost,
               coalesce(sum(net_amount - total_cost) filter (where has_cost), 0) as profit
        from in_range
        group by 1
      ) t
    ), '[]'::jsonb),
    'by_client_type', coalesce((
      select jsonb_agg(row_to_json(t) order by t.net_sales desc)
      from (
        select coalesce(ct.client_type, 'none') as key,
               count(*) as bookings,
               sum(r.net_amount) as net_sales
        from in_range r
        left join contacts ct on ct.id = r.contact_id
        group by 1
      ) t
    ), '[]'::jsonb),
    'by_package', coalesce((
      select jsonb_agg(row_to_json(t) order by t.net_sales desc)
      from (
        select case when pk.id is null then 'service' else 'package' end as kind,
               coalesce(pk.name, r.service_type, 'unspecified') as label,
               count(*) as bookings,
               coalesce(sum(r.pax), 0) as pax,
               sum(r.net_amount) as net_sales
        from in_range r
        left join packages pk on pk.id = r.package_id
        group by 1, 2
        order by sum(r.net_amount) desc
        limit 10
      ) t
    ), '[]'::jsonb),
    'by_staff', coalesce((
      select jsonb_agg(row_to_json(t) order by t.net_sales desc)
      from (
        select coalesce(nullif(trim(pr.name), ''), pr.email, 'Unknown') as label,
               count(*) as bookings,
               sum(r.net_amount) as net_sales
        from in_range r
        left join profiles pr on pr.id = r.created_by
        group by 1
      ) t
    ), '[]'::jsonb),
    'by_source', coalesce((
      select jsonb_agg(row_to_json(t) order by t.net_sales desc)
      from (
        select lead_source as key,
               count(*) as bookings,
               sum(net_amount) as net_sales
        from in_range
        group by 1
      ) t
    ), '[]'::jsonb),
    'lead_conversion', coalesce((
      select jsonb_agg(row_to_json(t) order by t.leads desc)
      from (
        select public.contact_lead_source(c.id) as key,
               count(*) as leads,
               count(*) filter (where exists (
                 select 1 from live_statements s
                 where s.contact_id = c.id and s.status = 'confirmed'
               )) as converted
        from contacts c
        where (c.created_at at time zone 'Asia/Manila')::date between p_from and p_to
           or c.id in (select r.contact_id from in_range r)
        group by 1
      ) t
    ), '[]'::jsonb),
    'quotes', (
      select jsonb_build_object(
        'created', count(*),
        'converted', count(*) filter (where exists (
          select 1 from live_statements s where s.quote_id = q.id and s.status = 'confirmed'
        ))
      )
      from quotes q
      where (q.created_at at time zone 'Asia/Manila')::date between p_from and p_to
    ),
    'due_soon', coalesce((
      select jsonb_agg(row_to_json(t) order by t.next_due_date)
      from (
        select id, soa_no, bill_to_name, next_due_date, balance
        from sales
        where balance > 0 and next_due_date between v_today and v_today + 14
        order by next_due_date
        limit 20
      ) t
    ), '[]'::jsonb),
    'overdue', coalesce((
      select jsonb_agg(row_to_json(t) order by t.next_due_date)
      from (
        select id, soa_no, bill_to_name, next_due_date, balance
        from sales
        where balance > 0 and next_due_date < v_today
        order by next_due_date
        limit 20
      ) t
    ), '[]'::jsonb),
    'departures', coalesce((
      select jsonb_agg(row_to_json(t) order by t.travel_start)
      from (
        select id, soa_no, bill_to_name, travel_start, travel_end, pax, balance
        from sales
        where travel_start between v_today and v_today + 30
        order by travel_start
        limit 20
      ) t
    ), '[]'::jsonb),
    'gaps', jsonb_build_object(
      'confirmed_leads_without_sale', coalesce((
        select jsonb_agg(row_to_json(t))
        from (
          select c.id, c.name, c.stage
          from contacts c
          where c.stage in ('confirmation', 'won')
            and not exists (
              select 1 from live_statements s
              where s.contact_id = c.id and s.status = 'confirmed'
            )
          order by c.stage_changed_at desc nulls last
          limit 20
        ) t
      ), '[]'::jsonb),
      'confirmed_leads_without_sale_count', (
        select count(*) from contacts c
        where c.stage in ('confirmation', 'won')
          and not exists (
            select 1 from live_statements s
            where s.contact_id = c.id and s.status = 'confirmed'
          )
      ),
      'missing_service', (select count(*) from in_range where service_type is null),
      'missing_cost', (select count(*) from in_range where not has_cost),
      'stale_issued', (
        select count(*) from live_statements
        where status = 'issued' and issue_date < v_today - 30
      )
    )
  ) into v_result;

  return v_result;
end;
$$;

-- ============================================================================
-- (2) sales_trend()
-- ============================================================================

drop function public.sales_trend(integer);

create function public.sales_trend(p_months integer default 12)
returns table (
  month date,
  bookings bigint,
  net_sales numeric,
  with_cost bigint,
  costs numeric,
  profit numeric,
  collected numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this_month date := date_trunc('month', (now() at time zone 'Asia/Manila'))::date;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_months is null or p_months < 1 or p_months > 36 then
    raise exception 'invalid months' using errcode = '22023';
  end if;

  return query
  with live_statements as (
    select * from statements where deleted_at is null
  ),
  live_receipts as (
    select * from receipts where deleted_at is null
  ),
  months as (
    select (v_this_month - make_interval(months => g))::date as m
    from generate_series(p_months - 1, 0, -1) g
  ),
  sold as (
    select date_trunc('month', s.issue_date)::date as m,
           count(*) as bookings,
           sum(s.total_amount - s.tax_amount) as net_sales,
           count(*) filter (where c.statement_id is not null) as with_cost,
           coalesce(sum(c.total_cost), 0) as costs,
           coalesce(sum(s.total_amount - s.tax_amount - c.total_cost)
             filter (where c.statement_id is not null), 0) as profit
    from live_statements s
    left join statement_costs c on c.statement_id = s.id
    where s.status = 'confirmed'
      and s.issue_date >= (select min(m) from months)
    group by 1
  ),
  cash as (
    select date_trunc('month', r.receipt_date)::date as m,
           sum(r.amount) as collected
    from live_receipts r
    join live_statements s on s.id = r.statement_id
    where s.status = 'confirmed'
      and r.receipt_date >= (select min(m) from months)
    group by 1
  )
  select months.m,
         coalesce(sold.bookings, 0),
         coalesce(sold.net_sales, 0),
         coalesce(sold.with_cost, 0),
         coalesce(sold.costs, 0),
         coalesce(sold.profit, 0),
         coalesce(cash.collected, 0)
  from months
  left join sold on sold.m = months.m
  left join cash on cash.m = months.m
  order by months.m;
end;
$$;

revoke execute on function public.sales_trend(integer) from public, anon;
grant execute on function public.sales_trend(integer) to authenticated, service_role;
