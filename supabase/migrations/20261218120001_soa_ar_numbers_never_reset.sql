-- AR and SOA numbers never restart: one running count per kind.
--
-- (1) doc_sequences -- one counter per kind ('receipt', 'statement'),
--     starting at 100001 and never reset. The 2-digit year prefix still
--     follows the date (ARs: receipt date; SOAs: year created, Manila
--     time), so the last AR of 2026 might be 26-100245 and the first of
--     2027 27-100246. Past 199999 it keeps counting (200000, ...).
--     Replaces doc_counters (one counter per kind per year).
-- (2) Existing ARs and SOAs are renumbered (staging data only), same order
--     as before: ARs by receipt date, SOAs by creation time. The AR move
--     log's SOA numbers follow.

-- ============================================================================
-- (1) doc_sequences
-- ============================================================================

-- No policies: only the numbering triggers (SECURITY DEFINER) touch it.
create table public.doc_sequences (
  kind text primary key check (kind in ('receipt', 'statement')),
  last_no integer not null check (last_no >= 100001)
);

alter table public.doc_sequences enable row level security;

-- Next number for a kind, prefixed with a year, e.g. ('receipt', 2026) ->
-- '26-100001'. Row-locked upsert, so two saves at once never share a number.
create or replace function public.next_doc_no(p_kind text, p_year integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no integer;
begin
  insert into doc_sequences (kind, last_no) values (p_kind, 100001)
  on conflict (kind) do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_no;
  return lpad((p_year % 100)::text, 2, '0') || '-' || v_no::text;
end;
$$;

revoke execute on function public.next_doc_no(text, integer) from public, anon, authenticated;

-- ============================================================================
-- (2) Renumber existing rows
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

drop table public.doc_counters;
