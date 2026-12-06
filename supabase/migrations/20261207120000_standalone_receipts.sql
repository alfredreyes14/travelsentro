-- Acknowledgement Receipts (ARs) become their own records.
--
-- Before: payments were rows inside statements.payments (jsonb), typed in
-- on the SOA, and an AR number (AR-000001) was made per payment on its
-- first email (statement_receipts).
--
-- Now:
-- (1) receipts -- one row per AR: the payment (date, amount, method,
--     reference, "for" note) and the SOA it pays towards. Every AR belongs
--     to exactly one SOA (statement_id is required); it can be moved to
--     another SOA from either side. An SOA with ARs can't be deleted
--     (on delete restrict): move or delete its ARs first.
-- (2) receipt_no -- <year>-000001, the year of the receipt date, restarting
--     at 000001 each year. Counted per year in receipt_counters (row-locked
--     upsert, so two ARs saved at once never share a number). The number
--     never changes, so an AR can't be moved to a date in another year.
-- (3) An SOA's payments ARE its ARs: statements.payments is dropped, and
--     amount_paid / next_due_date are worked out by the database from the
--     SOA's ARs on every save of either (same rules as lib/soa/totals.ts).
-- (4) Existing payments become ARs, numbered in date order. Nothing has
--     been issued yet, so the old AR-000001 numbers are not kept. Receipt
--     emails already logged point at the new ARs.
-- (5) The sales reports count cash collected from ARs.
-- (6) erase_contact_as(): a kept sales SOA's ARs lose their reference and
--     "for" note (free text that may name the customer).
--
-- ARs use the SOA permissions (soa read/create/update/delete).

-- ============================================================================
-- (1) receipts
-- ============================================================================

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_no text unique not null default '',
  statement_id uuid not null references public.statements(id) on delete restrict,
  receipt_date date not null default ((now() at time zone 'Asia/Manila')::date),
  amount numeric(12, 2) not null check (amount > 0),
  method text check (method is null or method in (
    'cash', 'gcash', 'maya', 'bank_transfer', 'card', 'check', 'other'
  )),
  reference text,
  -- What the payment is for, printed on the AR (e.g. "Downpayment").
  purpose text check (purpose is null or length(purpose) <= 200),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Only used while moving the old payments over; dropped below.
  legacy_payment_id text
);

create index receipts_statement_id_idx on public.receipts (statement_id);
create index receipts_receipt_date_idx on public.receipts (receipt_date desc);

alter table public.receipts enable row level security;

create policy "soa readers read receipts" on public.receipts
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'read'));

create policy "soa creators add receipts" on public.receipts
  for insert to authenticated
  with check (public.has_module_permission((select auth.uid()), 'soa', 'create'));

create policy "soa editors edit receipts" on public.receipts
  for update to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'update'))
  with check (public.has_module_permission((select auth.uid()), 'soa', 'update'));

create policy "soa deleters delete receipts" on public.receipts
  for delete to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'delete'));

-- ============================================================================
-- (2) receipt_no
-- ============================================================================

-- No policies: only the numbering trigger (SECURITY DEFINER) touches it.
create table public.receipt_counters (
  year integer primary key,
  last_no integer not null check (last_no > 0)
);

alter table public.receipt_counters enable row level security;

create function public.set_receipt_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year integer;
  v_no integer;
begin
  if tg_op = 'UPDATE' then
    new.receipt_no := old.receipt_no;
    if extract(year from new.receipt_date)::int <> extract(year from old.receipt_date)::int then
      raise exception 'receipt date must stay in %', extract(year from old.receipt_date)::int
        using errcode = '22023', hint = 'receipt_year_locked';
    end if;
    return new;
  end if;

  v_year := extract(year from new.receipt_date)::int;
  insert into receipt_counters (year, last_no) values (v_year, 1)
  on conflict (year) do update set last_no = receipt_counters.last_no + 1
  returning last_no into v_no;
  new.receipt_no := v_year::text || '-' || lpad(v_no::text, 6, '0');
  return new;
end;
$$;

revoke execute on function public.set_receipt_no() from public, anon, authenticated;

create trigger receipts_set_receipt_no
  before insert or update on public.receipts
  for each row execute function public.set_receipt_no();

-- ============================================================================
-- (3) + (4) payments -> receipts
-- ============================================================================

alter table public.statements drop constraint statements_paid_matches_payments;

-- Oldest payment first, so the numbers follow the payment dates.
insert into public.receipts (
  statement_id, receipt_date, amount, method, reference, purpose,
  created_by, created_at, updated_at, legacy_payment_id
)
select s.id,
       (p ->> 'date')::date,
       round((p ->> 'amount')::numeric, 2),
       nullif(p ->> 'method', ''),
       nullif(trim(p ->> 'reference'), ''),
       nullif(trim(p ->> 'purpose'), ''),
       s.created_by,
       s.created_at,
       s.updated_at,
       p ->> 'id'
from public.statements s
cross join lateral jsonb_array_elements(s.payments) with ordinality as e(p, ord)
order by (p ->> 'date')::date, s.created_at, ord;

-- Receipt emails already sent point at the new ARs.
alter table public.statement_emails drop constraint statement_emails_receipt_id_fkey;

update public.statement_emails e
set receipt_id = r.id
from public.statement_receipts old
join public.receipts r
  on r.statement_id = old.statement_id and r.legacy_payment_id = old.payment_id
where e.receipt_id = old.id;

-- A receipt email whose payment no longer exists keeps its log line.
update public.statement_emails
set receipt_id = null
where receipt_id is not null
  and not exists (select 1 from public.receipts r where r.id = receipt_id);

alter table public.statement_emails
  add constraint statement_emails_receipt_id_fkey
  foreign key (receipt_id) references public.receipts(id) on delete set null;

create index statement_emails_receipt_id_idx on public.statement_emails (receipt_id);

drop table public.statement_receipts;
drop function public.generate_receipt_no();
drop sequence public.receipt_no_seq;

alter table public.receipts drop column legacy_payment_id;
alter table public.statements drop column payments;
drop function public.statement_payments_total(jsonb);

-- When the customer's next payment is due: the first installment (by due
-- date, ties in their order) not fully covered by what's paid, or the
-- SOA's own due date when there's no schedule. Null once nothing is owed.
-- Same rules as computeNextDueDate() in lib/soa/totals.ts.
create function public.statement_next_due_date(
  p_installments jsonb,
  p_due_date date,
  p_total numeric,
  p_paid numeric
) returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  v_left numeric := greatest(coalesce(p_paid, 0), 0);
  v_amount numeric;
  r record;
begin
  if coalesce(p_total, 0) - coalesce(p_paid, 0) <= 0 then
    return null;
  end if;

  for r in
    select (e ->> 'dueDate')::date as due, (e ->> 'amount')::numeric as amount
    from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb)) with ordinality as x(e, ord)
    order by (e ->> 'dueDate')::date, ord
  loop
    v_amount := greatest(round(coalesce(r.amount, 0), 2), 0);
    if v_left >= v_amount then
      v_left := v_left - v_amount;
    else
      return r.due;
    end if;
  end loop;

  return p_due_date;
end;
$$;

revoke execute on function public.statement_next_due_date(jsonb, date, numeric, numeric)
  from public, anon;
grant execute on function public.statement_next_due_date(jsonb, date, numeric, numeric)
  to authenticated, service_role;

-- amount_paid and next_due_date are never taken from the browser: they
-- come from the SOA's ARs. SECURITY DEFINER so the sum always sees every
-- AR, whoever saves.
create function public.statements_set_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.amount_paid := coalesce(
    (select sum(r.amount) from receipts r where r.statement_id = new.id), 0
  );
  new.next_due_date := public.statement_next_due_date(
    new.installments, new.due_date, new.total_amount, new.amount_paid
  );
  return new;
end;
$$;

revoke execute on function public.statements_set_paid() from public, anon, authenticated;

create trigger statements_set_paid
  before insert or update on public.statements
  for each row execute function public.statements_set_paid();

-- Saving, moving or deleting an AR refreshes the SOA(s) it touched.
create function public.receipts_refresh_statement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update statements
  set amount_paid = amount_paid
  where id in (
    case when tg_op <> 'INSERT' then old.statement_id end,
    case when tg_op <> 'DELETE' then new.statement_id end
  );
  return null;
end;
$$;

revoke execute on function public.receipts_refresh_statement() from public, anon, authenticated;

create trigger receipts_refresh_statement
  after insert or update or delete on public.receipts
  for each row execute function public.receipts_refresh_statement();

-- Every SOA's paid amount and next due date, from its ARs.
update public.statements set amount_paid = amount_paid;

-- ============================================================================
-- (5) Reports: cash collected comes from ARs (by receipt date)
-- ============================================================================
-- Unchanged from 20261130120000 except the "paid" / "cash" parts.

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
    select s.status, r.amount
    from receipts r
    join statements s on s.id = r.statement_id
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


create or replace function public.sales_trend(p_months integer default 12)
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
    select date_trunc('month', r.receipt_date)::date as m,
           sum(r.amount) as collected
    from receipts r
    join statements s on s.id = r.statement_id
    where s.status = 'confirmed'
      and r.receipt_date >= (select min(m) from months)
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

-- ============================================================================
-- (6) erase_contact_as(): ARs on kept sales lose reference and "for" note
-- ============================================================================
-- Unchanged from 20261204120000 except the AR parts.

create or replace function public.erase_contact_as(
  p_contact_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_psid text;
  v_document_keys text[];
  v_statement_keys text[];
  v_counts jsonb;
  v_keep uuid[];
begin
  if p_action not in ('delete_lead', 'auto_cleanup') then
    raise exception 'unknown action' using errcode = '22023';
  end if;

  select messenger_psid into v_psid from contacts where id = p_contact_id for update;
  if not found then
    return null;
  end if;

  -- Sales records: confirmed now, confirmed once and then cancelled, or
  -- with an AR.
  select coalesce(array_agg(s.id), '{}') into v_keep
  from statements s
  where s.contact_id = p_contact_id
    and (s.status = 'confirmed'
         or s.confirmed_at is not null
         or exists (select 1 from receipts r where r.statement_id = s.id));

  select jsonb_build_object(
    'inquiries', (select count(*) from inquiries where contact_id = p_contact_id),
    'messages', (select count(*) from messages where contact_id = p_contact_id),
    'contact_logs', (select count(*) from contact_logs where contact_id = p_contact_id),
    'documents', (select count(*) from contact_documents where contact_id = p_contact_id),
    'quotes', (select count(*) from quotes where contact_id = p_contact_id),
    'statements', (select count(*) from statements
                   where contact_id = p_contact_id and not (id = any (v_keep))),
    'statements_kept', coalesce(array_length(v_keep, 1), 0)
  ) into v_counts;

  select coalesce(array_agg(storage_key), '{}') into v_document_keys
  from contact_documents where contact_id = p_contact_id;

  select coalesce(array_agg(file_storage_key) filter (where file_storage_key is not null), '{}')
  into v_statement_keys
  from statements where contact_id = p_contact_id;

  insert into erased_meta_leads (leadgen_id_hash)
  select public.meta_lead_hash(external_id)
  from inquiries
  where contact_id = p_contact_id and source = 'meta_lead_ad' and external_id is not null
  on conflict (leadgen_id_hash) do nothing;

  delete from messenger_threads
  where contact_id = p_contact_id or (v_psid is not null and psid = v_psid);

  -- Statements first: a statement can point at one of these quotes.
  -- statement_emails go with them (ON DELETE CASCADE).
  -- Confirmed SOAs are sales records, kept for accounting and tax: the
  -- amounts, dates, payments and costs stay; everything that identifies
  -- the customer goes (name, details, remarks, the attached original and
  -- the email log, which holds their address). Their file key is already
  -- in v_statement_keys, so the file is deleted too.
  delete from statement_emails se
  using statements s
  where se.statement_id = s.id and s.id = any (v_keep);
  update statements
  set bill_to_name = 'Erased customer',
      bill_to_details = null,
      remarks = null,
      original_no = null,
      file_storage_key = null,
      file_name = null,
      file_content_type = null,
      file_size_bytes = null,
      contact_id = null,
      updated_at = now()
  where id = any (v_keep);
  -- Their ARs keep the amounts and dates; the reference and "for" note
  -- are free text that may name the customer.
  update receipts
  set reference = null,
      purpose = null,
      updated_at = now()
  where statement_id = any (v_keep)
    and (reference is not null or purpose is not null);
  delete from statements where contact_id = p_contact_id;
  delete from quotes where contact_id = p_contact_id;

  -- Cascades to inquiries, messages, message_clicks, contact_logs,
  -- contact_documents and meta_outbox; vouchers are unlinked.
  delete from contacts where id = p_contact_id;

  insert into activity_log (actor_id, actor_name, action, contact_ids, details)
  values (p_actor_id, p_actor_name, p_action, array[p_contact_id], v_counts);

  return jsonb_build_object(
    'counts', v_counts,
    'storage_keys', to_jsonb(v_document_keys || v_statement_keys)
  );
end;
$$;
