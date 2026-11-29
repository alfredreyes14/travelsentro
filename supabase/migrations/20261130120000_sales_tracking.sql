-- Sales tracking: confirmed SOAs are sales.
--
-- (1) statements gains
--       * status: issued -> confirmed -> cancelled. Only confirmed SOAs count
--         as sales. confirmed_at/by and cancelled_at/by are set by a trigger,
--         never by the browser.
--       * booking details: service_type, package_id, travel dates, pax.
--       * stored amounts: subtotal_amount, discount_amount, tax_amount (next
--         to the existing total_amount), so reports never redo the SOA math.
--         total = subtotal - discount + tax, enforced by a check.
--       * taxes: the taxes ticked on this SOA, with the rate copied in when
--         it was added, so changing a rate later never changes an old SOA.
--     Every stored payment gets an id (for receipts), and may carry a method
--     and a reference. amount_paid must equal the payments list (check).
--     Previous SOAs keep a payments list too; an existing paid amount becomes
--     one payment dated on the statement date (editable).
-- (2) taxes -- the tax settings page (admins edit; SOA users read).
-- (3) statement_costs -- supplier costs per SOA, for profit. Its own table so
--     the database itself hides costs from staff without the Costs
--     permission (has_module_permission(.., 'costs', ..)).
-- (4) statement_receipts -- one Acknowledgement Receipt number per payment
--     (AR-000001), reused on resend. statement_emails logs each send.
-- (5) sales_dashboard() / sales_trend() -- admin-only report functions.

-- ============================================================================
-- (1) statements
-- ============================================================================

alter table public.statements
  add column status text not null default 'issued'
    check (status in ('issued', 'confirmed', 'cancelled')),
  add column confirmed_at timestamptz,
  add column confirmed_by uuid references public.profiles(id) on delete set null,
  add column cancelled_at timestamptz,
  add column cancelled_by uuid references public.profiles(id) on delete set null,
  add column cancel_reason text,
  add column service_type text
    check (service_type is null or service_type in (
      'tour_package', 'visa_services', 'custom_tour', 'flight_accommodation', 'other'
    )),
  add column package_id uuid references public.packages(id) on delete set null,
  add column travel_start date,
  add column travel_end date,
  add column pax integer check (pax is null or pax > 0),
  add column taxes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(taxes) = 'array'),
  add column subtotal_amount numeric(12, 2) not null default 0 check (subtotal_amount >= 0),
  add column discount_amount numeric(12, 2) not null default 0 check (discount_amount >= 0),
  add column tax_amount numeric(12, 2) not null default 0 check (tax_amount >= 0),
  add constraint statements_travel_dates_ordered check (
    travel_start is null or travel_end is null or travel_end >= travel_start
  ),
  add constraint statements_confirmed_has_time check (
    status <> 'confirmed' or confirmed_at is not null
  ),
  add constraint statements_cancelled_has_time check (
    status <> 'cancelled' or cancelled_at is not null
  );

create index statements_status_issue_date_idx on public.statements (status, issue_date);
create index statements_package_id_idx on public.statements (package_id);

-- Existing amounts: a generated SOA's subtotal is its line items; whatever
-- the total is below that was discounts (no SOA had taxes before). A
-- previous SOA's subtotal is its typed total.
update public.statements s
set subtotal_amount = s.total_amount + greatest(lines.subtotal - s.total_amount, 0),
    discount_amount = greatest(lines.subtotal - s.total_amount, 0)
from (
  select st.id,
         coalesce(sum(round(
           (li ->> 'quantity')::numeric * (li ->> 'unitPrice')::numeric, 2
         )), 0) as subtotal
  from public.statements st
  left join lateral jsonb_array_elements(st.line_items) li on true
  group by st.id
) lines
where lines.id = s.id;

alter table public.statements
  add constraint statements_total_matches_parts check (
    total_amount = subtotal_amount - discount_amount + tax_amount
  );

-- Every payment gets an id (receipts point at it). Order is kept.
update public.statements
set payments = (
  select jsonb_agg(p || jsonb_build_object('id', gen_random_uuid()::text) order by ord)
  from jsonb_array_elements(payments) with ordinality as e(p, ord)
)
where jsonb_array_length(payments) > 0;

-- A previous SOA's paid amount becomes one payment on its statement date.
update public.statements
set payments = jsonb_build_array(jsonb_build_object(
  'id', gen_random_uuid()::text,
  'date', issue_date::text,
  'amount', amount_paid
))
where kind = 'previous' and amount_paid > 0 and jsonb_array_length(payments) = 0;

create function public.statement_payments_total(p_payments jsonb)
returns numeric
language sql
immutable
set search_path = public
as $$
  select coalesce(sum(round((e ->> 'amount')::numeric, 2)), 0)
  from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) e
$$;

-- amount_paid is computed from the payments list by the app; line any
-- drifted row up with its list before the check goes on.
update public.statements
set amount_paid = public.statement_payments_total(payments)
where amount_paid <> public.statement_payments_total(payments);

alter table public.statements
  add constraint statements_paid_matches_payments check (
    amount_paid = public.statement_payments_total(payments)
  );

-- Status times and who did it come from the database, not the browser.
create function public.statements_track_status()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    new.confirmed_at := old.confirmed_at;
    new.confirmed_by := old.confirmed_by;
    new.cancelled_at := old.cancelled_at;
    new.cancelled_by := old.cancelled_by;
    if new.status <> 'cancelled' then
      new.cancel_reason := null;
    end if;
    return new;
  end if;

  if new.status = 'confirmed' then
    new.confirmed_at := now();
    new.confirmed_by := auth.uid();
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.cancel_reason := null;
  elsif new.status = 'cancelled' then
    -- confirmed_at stays: it records that the sale was once confirmed.
    new.cancelled_at := now();
    new.cancelled_by := auth.uid();
  else
    new.confirmed_at := null;
    new.confirmed_by := null;
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.cancel_reason := null;
  end if;
  return new;
end;
$$;

create trigger statements_track_status
  before insert or update on public.statements
  for each row execute function public.statements_track_status();

-- ============================================================================
-- (2) taxes
-- ============================================================================

create table public.taxes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  rate numeric(6, 3) not null check (rate > 0 and rate <= 100),
  is_active boolean not null default true,
  -- Ticked on new SOAs by default.
  default_on boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid()
);

alter table public.taxes enable row level security;

create policy "soa users and admins read taxes" on public.taxes
  for select to authenticated
  using (
    public.is_admin((select auth.uid()))
    or public.has_module_permission((select auth.uid()), 'soa', 'read')
  );

create policy "admins add taxes" on public.taxes
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit taxes" on public.taxes
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

create policy "admins delete taxes" on public.taxes
  for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- Prices are VAT-exclusive today: VAT is available on every SOA but off
-- until ticked.
insert into public.taxes (name, rate, is_active, default_on, sort_order, updated_by)
values ('VAT', 12, true, false, 0, null);

-- ============================================================================
-- (3) statement_costs
-- ============================================================================

create function public.cost_lines_total(p_lines jsonb)
returns numeric
language sql
immutable
set search_path = public
as $$
  select coalesce(sum(round((e ->> 'amount')::numeric, 2)), 0)
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e
$$;

create table public.statement_costs (
  statement_id uuid primary key references public.statements(id) on delete cascade,
  -- [{ description, supplier?, amount }]. One line is fine for a lump sum.
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  total_cost numeric(12, 2) not null default 0 check (total_cost >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  constraint statement_costs_total_matches_lines check (
    total_cost = public.cost_lines_total(lines)
  )
);

alter table public.statement_costs enable row level security;

create policy "costs readers read statement costs" on public.statement_costs
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'costs', 'read'));

create policy "costs editors add statement costs" on public.statement_costs
  for insert to authenticated
  with check (public.has_module_permission((select auth.uid()), 'costs', 'update'));

create policy "costs editors edit statement costs" on public.statement_costs
  for update to authenticated
  using (public.has_module_permission((select auth.uid()), 'costs', 'update'))
  with check (public.has_module_permission((select auth.uid()), 'costs', 'update'));

create policy "costs editors delete statement costs" on public.statement_costs
  for delete to authenticated
  using (public.has_module_permission((select auth.uid()), 'costs', 'update'));

-- ============================================================================
-- (4) statement_receipts
-- ============================================================================

create sequence public.receipt_no_seq start 1;
grant usage, select on sequence public.receipt_no_seq to authenticated;

create table public.statement_receipts (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.statements(id) on delete cascade,
  -- The payment's id inside statements.payments.
  payment_id text not null check (length(payment_id) > 0),
  receipt_no text unique not null default '',
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (statement_id, payment_id)
);

create function public.generate_receipt_no()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.receipt_no := 'AR-' || lpad(nextval('public.receipt_no_seq')::text, 6, '0');
  return new;
end;
$$;

create trigger statement_receipts_set_receipt_no
  before insert on public.statement_receipts
  for each row execute function public.generate_receipt_no();

alter table public.statement_receipts enable row level security;

create policy "soa readers read receipts" on public.statement_receipts
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'read'));

create policy "soa editors add receipts" on public.statement_receipts
  for insert to authenticated
  with check (public.has_module_permission((select auth.uid()), 'soa', 'update'));

alter table public.statement_emails
  add column kind text not null default 'statement'
    check (kind in ('statement', 'receipt')),
  add column receipt_id uuid references public.statement_receipts(id) on delete set null;

-- ============================================================================
-- (5) Reports (admins only)
-- ============================================================================

-- Where a sale's customer came from: their first inquiry's source, else
-- Messenger (a chat-only lead), else added by hand.
create function public.contact_lead_source(p_contact_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when p_contact_id is null then 'no_contact'
    else coalesce(
      (select i.source from inquiries i
        where i.contact_id = p_contact_id
        order by i.created_at
        limit 1),
      (select case when c.messenger_psid is not null then 'messenger' else 'manual' end
        from contacts c where c.id = p_contact_id),
      'no_contact'
    )
  end
$$;

revoke execute on function public.contact_lead_source(uuid) from public, anon, authenticated;
grant execute on function public.contact_lead_source(uuid) to service_role;

create function public.sales_dashboard(p_from date, p_to date)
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

  with sales as (
    select s.*,
           s.total_amount - s.tax_amount as net_amount,
           c.total_cost,
           c.statement_id is not null as has_cost,
           public.contact_lead_source(s.contact_id) as lead_source
    from statements s
    left join statement_costs c on c.statement_id = s.id
    where s.status = 'confirmed'
  ),
  in_range as (
    select * from sales where issue_date between p_from and p_to
  ),
  paid as (
    select s.status, round((p ->> 'amount')::numeric, 2) as amount
    from statements s
    cross join lateral jsonb_array_elements(s.payments) p
    where (p ->> 'date')::date between p_from and p_to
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
      from statements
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
        select coalesce(pk.name, 'No package') as label,
               count(*) as bookings,
               coalesce(sum(r.pax), 0) as pax,
               sum(r.net_amount) as net_sales
        from in_range r
        left join packages pk on pk.id = r.package_id
        group by 1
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
                 select 1 from statements s
                 where s.contact_id = c.id and s.status = 'confirmed'
               )) as converted
        from contacts c
        where (c.created_at at time zone 'Asia/Manila')::date between p_from and p_to
        group by 1
      ) t
    ), '[]'::jsonb),
    'quotes', (
      select jsonb_build_object(
        'created', count(*),
        'converted', count(*) filter (where exists (
          select 1 from statements s where s.quote_id = q.id and s.status = 'confirmed'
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
              select 1 from statements s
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
            select 1 from statements s
            where s.contact_id = c.id and s.status = 'confirmed'
          )
      ),
      'missing_service', (select count(*) from in_range where service_type is null),
      'missing_cost', (select count(*) from in_range where not has_cost),
      'stale_issued', (
        select count(*) from statements
        where status = 'issued' and issue_date < v_today - 30
      )
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke execute on function public.sales_dashboard(date, date) from public, anon;
grant execute on function public.sales_dashboard(date, date) to authenticated, service_role;

-- One row per month for the last p_months months (current month last).
create function public.sales_trend(p_months integer default 12)
returns table (
  month date,
  bookings bigint,
  net_sales numeric,
  with_cost bigint,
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
  with months as (
    select (v_this_month - make_interval(months => g))::date as m
    from generate_series(p_months - 1, 0, -1) g
  ),
  sold as (
    select date_trunc('month', s.issue_date)::date as m,
           count(*) as bookings,
           sum(s.total_amount - s.tax_amount) as net_sales,
           count(*) filter (where c.statement_id is not null) as with_cost,
           coalesce(sum(s.total_amount - s.tax_amount - c.total_cost)
             filter (where c.statement_id is not null), 0) as profit
    from statements s
    left join statement_costs c on c.statement_id = s.id
    where s.status = 'confirmed'
      and s.issue_date >= (select min(m) from months)
    group by 1
  ),
  cash as (
    select date_trunc('month', (p ->> 'date')::date)::date as m,
           sum(round((p ->> 'amount')::numeric, 2)) as collected
    from statements s
    cross join lateral jsonb_array_elements(s.payments) p
    where s.status = 'confirmed'
      and (p ->> 'date')::date >= (select min(m) from months)
    group by 1
  )
  select months.m,
         coalesce(sold.bookings, 0),
         coalesce(sold.net_sales, 0),
         coalesce(sold.with_cost, 0),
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

revoke execute on function public.statement_payments_total(jsonb) from public, anon;
grant execute on function public.statement_payments_total(jsonb) to authenticated, service_role;
revoke execute on function public.cost_lines_total(jsonb) from public, anon;
grant execute on function public.cost_lines_total(jsonb) to authenticated, service_role;
