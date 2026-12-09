-- Moving an AR to another SOA: same customer only, and every move is logged.
--
-- (1) statements_same_customer(a, b) -- two SOAs are for the same customer
--     when they are linked to the same CRM contact. If either has no
--     contact, their Bill-to names must match (case and spaces ignored).
--     Two different contacts never match, even with the same name.
--     Mirrored in lib/receipts/same-customer.ts for the pickers.
-- (2) Staff can only move an AR to an SOA for the same customer (hint
--     receipt_other_customer). The database's own jobs aren't held to it.
-- (3) receipt_moves -- who moved which AR, when, from which SOA to which.
--     Written by a trigger only; SOA readers can read it. SOA numbers are
--     copied in so the record reads the same after an SOA is removed.

-- ============================================================================
-- (1) statements_same_customer
-- ============================================================================

create function public.statements_same_customer(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
      when a.contact_id is not null and b.contact_id is not null
        then a.contact_id = b.contact_id
      else lower(btrim(a.bill_to_name)) = lower(btrim(b.bill_to_name))
    end
    from statements a, statements b
    where a.id = p_a and b.id = p_b
  ), false)
$$;

revoke execute on function public.statements_same_customer(uuid, uuid) from public, anon;
grant execute on function public.statements_same_customer(uuid, uuid) to authenticated, service_role;

-- ============================================================================
-- (2) Same customer only
-- ============================================================================

-- SECURITY INVOKER on purpose, so current_user tells staff apart from the
-- database's own jobs (as in receipts_soft_delete).
create function public.receipts_move_same_customer()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.statement_id is distinct from old.statement_id
     and not public.statements_same_customer(old.statement_id, new.statement_id) then
    raise exception 'receipt can only move to an SOA for the same customer'
      using errcode = '42501', hint = 'receipt_other_customer';
  end if;
  return new;
end;
$$;

revoke execute on function public.receipts_move_same_customer() from public, anon;

create trigger receipts_move_same_customer
  before update of statement_id on public.receipts
  for each row execute function public.receipts_move_same_customer();

-- ============================================================================
-- (3) receipt_moves
-- ============================================================================

create table public.receipt_moves (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  from_statement_id uuid references public.statements(id) on delete set null,
  to_statement_id uuid references public.statements(id) on delete set null,
  from_soa_no text not null,
  to_soa_no text not null,
  moved_by uuid references public.profiles(id) on delete set null,
  moved_by_name text,
  moved_at timestamptz not null default now()
);

create index receipt_moves_receipt_id_idx on public.receipt_moves (receipt_id, moved_at desc);

alter table public.receipt_moves enable row level security;

create policy "soa readers read receipt moves" on public.receipt_moves
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'read'));

revoke insert, update, delete on public.receipt_moves from anon, authenticated;

create function public.receipts_log_move()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.statement_id is not distinct from old.statement_id then
    return null;
  end if;

  insert into receipt_moves (
    receipt_id, from_statement_id, to_statement_id, from_soa_no, to_soa_no,
    moved_by, moved_by_name
  )
  select
    new.id, old.statement_id, new.statement_id,
    (select s.soa_no from statements s where s.id = old.statement_id),
    (select s.soa_no from statements s where s.id = new.statement_id),
    auth.uid(),
    (select coalesce(nullif(btrim(p.name), ''), p.email) from profiles p where p.id = auth.uid());
  return null;
end;
$$;

revoke execute on function public.receipts_log_move() from public, anon, authenticated;

create trigger receipts_log_move
  after update of statement_id on public.receipts
  for each row execute function public.receipts_log_move();
