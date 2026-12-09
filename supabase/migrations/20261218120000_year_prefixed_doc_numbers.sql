-- AR and SOA numbers: <2-digit year>-100001.
--
-- (1) doc_counters -- one counter per kind ('receipt', 'statement') per
--     year. Row-locked upsert, so two saves at once never share a number.
--     Replaces receipt_counters.
-- (2) receipt_no -- year of the receipt date: 26-100001, 26-100002, ...
--     Restarts at 100001 each year; past 199999 it keeps counting (200000).
--     The number never changes, so an AR can't be moved to a date in
--     another year (same rule as before).
-- (3) soa_no -- same rule, by the year the SOA is created (Manila time).
--     Replaces SOA-000001 (soa_no_seq). The number never changes.
-- (4) Existing ARs and SOAs are renumbered (staging data only): ARs by
--     receipt date, SOAs by creation time. The AR move log's SOA numbers
--     follow.

-- ============================================================================
-- (1) doc_counters
-- ============================================================================

-- No policies: only the numbering triggers (SECURITY DEFINER) touch it.
create table public.doc_counters (
  kind text not null check (kind in ('receipt', 'statement')),
  year integer not null,
  last_no integer not null check (last_no >= 100001),
  primary key (kind, year)
);

alter table public.doc_counters enable row level security;

-- Next number for a kind and year, e.g. ('receipt', 2026) -> '26-100001'.
create function public.next_doc_no(p_kind text, p_year integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no integer;
begin
  insert into doc_counters (kind, year, last_no) values (p_kind, p_year, 100001)
  on conflict (kind, year) do update set last_no = doc_counters.last_no + 1
  returning last_no into v_no;
  return lpad((p_year % 100)::text, 2, '0') || '-' || v_no::text;
end;
$$;

revoke execute on function public.next_doc_no(text, integer) from public, anon, authenticated;

-- ============================================================================
-- (2) receipt_no
-- ============================================================================

create or replace function public.set_receipt_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.receipt_no := old.receipt_no;
    if extract(year from new.receipt_date)::int <> extract(year from old.receipt_date)::int then
      raise exception 'receipt date must stay in %', extract(year from old.receipt_date)::int
        using errcode = '22023', hint = 'receipt_year_locked';
    end if;
    return new;
  end if;

  new.receipt_no := next_doc_no('receipt', extract(year from new.receipt_date)::int);
  return new;
end;
$$;

-- ============================================================================
-- (3) soa_no
-- ============================================================================

drop trigger statements_set_soa_no on public.statements;
drop function public.generate_soa_no();

create function public.set_soa_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.soa_no := old.soa_no;
    return new;
  end if;

  new.soa_no := next_doc_no(
    'statement',
    extract(year from (coalesce(new.created_at, now()) at time zone 'Asia/Manila'))::int
  );
  return new;
end;
$$;

revoke execute on function public.set_soa_no() from public, anon, authenticated;

create trigger statements_set_soa_no
  before insert or update on public.statements
  for each row execute function public.set_soa_no();

drop sequence public.soa_no_seq;

-- ============================================================================
-- (4) Renumber existing rows
-- ============================================================================

-- Numbering triggers force the old number on update: off while renumbering.
alter table public.receipts disable trigger receipts_set_receipt_no;
alter table public.statements disable trigger statements_set_soa_no;

-- Temporary values first, so the unique constraints never clash.
update public.receipts set receipt_no = 'tmp-' || id::text;
update public.statements set soa_no = 'tmp-' || id::text;

-- One row at a time, oldest first, so numbers follow that order.
do $$
declare
  r record;
begin
  for r in
    select id, extract(year from receipt_date)::int as y
    from public.receipts
    order by receipt_date, created_at, id
  loop
    update public.receipts set receipt_no = public.next_doc_no('receipt', r.y) where id = r.id;
  end loop;

  for r in
    select id, extract(year from (created_at at time zone 'Asia/Manila'))::int as y
    from public.statements
    order by created_at, id
  loop
    update public.statements set soa_no = public.next_doc_no('statement', r.y) where id = r.id;
  end loop;
end;
$$;

-- The AR move log keeps SOA numbers as text: point them at the new ones.
update public.receipt_moves m
set from_soa_no = coalesce((select s.soa_no from public.statements s where s.id = m.from_statement_id), m.from_soa_no),
    to_soa_no = coalesce((select s.soa_no from public.statements s where s.id = m.to_statement_id), m.to_soa_no);

alter table public.receipts enable trigger receipts_set_receipt_no;
alter table public.statements enable trigger statements_set_soa_no;

drop table public.receipt_counters;
