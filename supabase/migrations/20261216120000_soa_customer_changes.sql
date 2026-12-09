-- Every change of an SOA's customer is logged.
--
-- statement_contact_changes -- who changed which SOA's customer, when, from
-- which CRM contact to which. Written by a trigger only; SOA readers can
-- read it. Linking an older SOA that had no customer counts as a change
-- (from nobody). Creating an SOA doesn't.
--
-- Only contact ids are kept, never names: when a customer is erased, their
-- id is cleared here too (on delete set null), so nothing about them stays.

create table public.statement_contact_changes (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.statements(id) on delete cascade,
  from_contact_id uuid references public.contacts(id) on delete set null,
  to_contact_id uuid references public.contacts(id) on delete set null,
  -- Whether there was a customer before / after: kept even once the
  -- contact itself is erased and its id cleared.
  had_from boolean not null,
  has_to boolean not null,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_by_name text,
  changed_at timestamptz not null default now()
);

create index statement_contact_changes_statement_id_idx
  on public.statement_contact_changes (statement_id, changed_at desc);

alter table public.statement_contact_changes enable row level security;

create policy "soa readers read customer changes" on public.statement_contact_changes
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'soa', 'read'));

revoke insert, update, delete on public.statement_contact_changes from anon, authenticated;

create function public.statements_log_contact_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.contact_id is not distinct from old.contact_id then
    return null;
  end if;

  insert into statement_contact_changes (
    statement_id, from_contact_id, to_contact_id, had_from, has_to,
    changed_by, changed_by_name
  )
  values (
    new.id, old.contact_id, new.contact_id,
    old.contact_id is not null, new.contact_id is not null,
    auth.uid(),
    (select coalesce(nullif(btrim(p.name), ''), p.email) from profiles p where p.id = auth.uid())
  );
  return null;
end;
$$;

revoke execute on function public.statements_log_contact_change() from public, anon, authenticated;

create trigger statements_log_contact_change
  after update of contact_id on public.statements
  for each row execute function public.statements_log_contact_change();
