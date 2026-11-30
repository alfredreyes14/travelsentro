-- SOAs and Acknowledgement Receipts (ARs) are never deleted for good.
--
-- (1) statements / receipts gain deleted_at + deleted_by. "Delete" in the
--     admin sets them (soft delete); "Restore" clears them. When and by
--     whom come from the database, never the browser. Soft-deleting or
--     restoring needs the SOA Delete permission.
-- (2) Rules, enforced by triggers:
--     * a deleted SOA or AR is read-only for staff (only Restore works);
--       the database's own jobs (privacy erasure, paid-amount refresh)
--       still update them,
--     * an SOA with active ARs can't be deleted: move or delete them first,
--     * an active AR can't be on a deleted SOA (no new AR, move or restore
--       onto one),
--     * created_by is set from the signed-in user and never changes.
-- (3) Permanent deletes are taken away from staff: no DELETE policy and no
--     DELETE privilege on either table.
-- (4) A deleted AR no longer counts as paid on its SOA. Deleted SOAs and
--     ARs are left out of the sales reports.
-- (5) erase_contact_as() ("Delete customer") no longer deletes SOAs: every
--     SOA of the customer is anonymized, and the ones that aren't sales
--     records are soft-deleted.
-- (6) Hardening: created_by on SOAs and ARs is always the signed-in staff
--     member and never changes (the "by staff" sales report counts it),
--     and a deleted SOA's costs are read-only too.

-- ============================================================================
-- (1) columns
-- ============================================================================

alter table public.statements
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.profiles(id) on delete set null;

alter table public.receipts
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.profiles(id) on delete set null;

create index statements_deleted_at_idx on public.statements (deleted_at);
create index receipts_deleted_at_idx on public.receipts (deleted_at);

-- ============================================================================
-- (2) rules
-- ============================================================================

-- SECURITY INVOKER on purpose: current_user is then the caller's role
-- ('authenticated' for staff through the API). Inside the database's own
-- SECURITY DEFINER jobs it is the owner, so those aren't held to the
-- staff-only rules.
create function public.statements_soft_delete()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_staff boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if v_staff then
      new.deleted_at := null;
      new.deleted_by := null;
      new.created_by := auth.uid();
    end if;
    return new;
  end if;

  new.created_by := old.created_by;

  if v_staff then
    if old.deleted_at is not null and new.deleted_at is not null then
      raise exception 'statement is deleted'
        using errcode = '42501', hint = 'statement_deleted';
    end if;
    if new.deleted_at is distinct from old.deleted_at
       and not public.has_module_permission(auth.uid(), 'soa', 'delete') then
      raise exception 'permission denied' using errcode = '42501';
    end if;
  end if;

  if old.deleted_at is null and new.deleted_at is not null then
    if exists (select 1 from receipts r where r.statement_id = new.id and r.deleted_at is null) then
      raise exception 'statement has receipts'
        using errcode = '23503', hint = 'statement_has_receipts';
    end if;
    new.deleted_at := now();
    new.deleted_by := auth.uid();
  elsif old.deleted_at is not null and new.deleted_at is null then
    new.deleted_by := null;
  else
    new.deleted_at := old.deleted_at;
    new.deleted_by := old.deleted_by;
  end if;
  return new;
end;
$$;

revoke execute on function public.statements_soft_delete() from public, anon;

create trigger statements_soft_delete
  before insert or update on public.statements
  for each row execute function public.statements_soft_delete();

create function public.receipts_soft_delete()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_staff boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if v_staff then
      new.deleted_at := null;
      new.deleted_by := null;
      new.created_by := auth.uid();
    end if;
  else
    new.created_by := old.created_by;
    if v_staff then
      if old.deleted_at is not null and new.deleted_at is not null then
        raise exception 'receipt is deleted'
          using errcode = '42501', hint = 'receipt_deleted';
      end if;
      if new.deleted_at is distinct from old.deleted_at
         and not public.has_module_permission(auth.uid(), 'soa', 'delete') then
        raise exception 'permission denied' using errcode = '42501';
      end if;
    end if;

    if old.deleted_at is null and new.deleted_at is not null then
      new.deleted_at := now();
      new.deleted_by := auth.uid();
    elsif old.deleted_at is not null and new.deleted_at is null then
      new.deleted_by := null;
    else
      new.deleted_at := old.deleted_at;
      new.deleted_by := old.deleted_by;
    end if;
  end if;

  if new.deleted_at is null
     and exists (select 1 from statements s where s.id = new.statement_id and s.deleted_at is not null) then
    raise exception 'statement is deleted'
      using errcode = '23503', hint = 'statement_deleted';
  end if;
  return new;
end;
$$;

revoke execute on function public.receipts_soft_delete() from public, anon;

create trigger receipts_soft_delete
  before insert or update on public.receipts
  for each row execute function public.receipts_soft_delete();

-- A deleted SOA's supplier costs are read-only for staff too.
create function public.statement_costs_live_statement()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and exists (
       select 1 from statements s
       where s.id = case when tg_op = 'DELETE' then old.statement_id else new.statement_id end
         and s.deleted_at is not null
     ) then
    raise exception 'statement is deleted'
      using errcode = '42501', hint = 'statement_deleted';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function public.statement_costs_live_statement() from public, anon;

create trigger statement_costs_live_statement
  before insert or update or delete on public.statement_costs
  for each row execute function public.statement_costs_live_statement();

-- ============================================================================
-- (3) no permanent deletes for staff
-- ============================================================================

drop policy "soa delete statements" on public.statements;
drop policy "soa deleters delete receipts" on public.receipts;
revoke delete on public.statements from anon, authenticated;
revoke delete on public.receipts from anon, authenticated;

-- ============================================================================
-- (4) paid amounts and reports leave deleted ARs / SOAs out
-- ============================================================================

-- Unchanged from 20261205120000 except deleted ARs don't count.
create or replace function public.statements_set_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.amount_paid := coalesce(
    (select sum(r.amount) from receipts r
      where r.statement_id = new.id and r.deleted_at is null), 0
  );
  new.next_due_date := public.statement_next_due_date(
    new.installments, new.due_date, new.total_amount, new.amount_paid
  );
  return new;
end;
$$;

-- Unchanged from 20261205120000 except they read live_statements /
-- live_receipts (deleted rows left out).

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
                 select 1 from live_statements s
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
         coalesce(sold.profit, 0),
         coalesce(cash.collected, 0)
  from months
  left join sold on sold.m = months.m
  left join cash on cash.m = months.m
  order by months.m;
end;
$$;

-- ============================================================================
-- (5) erase_contact_as(): anonymize and soft-delete instead of deleting
-- ============================================================================
-- Unchanged from 20261205120000 except the SOA part.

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
         or exists (select 1 from receipts r
                    where r.statement_id = s.id and r.deleted_at is null));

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

  -- SOAs are never deleted for good. Every SOA of this customer loses what
  -- identifies them (name, details, remarks, the attached original, the
  -- email log with their address, and their ARs' references and "for"
  -- notes); amounts, dates and numbers stay. Sales records (v_keep) stay
  -- as they are otherwise; the rest are soft-deleted. Their file keys are
  -- already in v_statement_keys, so the files are deleted too.
  delete from statement_emails se
  using statements s
  where se.statement_id = s.id and s.contact_id = p_contact_id;
  update receipts r
  set reference = null,
      purpose = null,
      updated_at = now()
  from statements s
  where r.statement_id = s.id
    and s.contact_id = p_contact_id
    and (r.reference is not null or r.purpose is not null);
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
      deleted_at = case when id = any (v_keep) then deleted_at else coalesce(deleted_at, now()) end,
      updated_at = now()
  where contact_id = p_contact_id;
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
