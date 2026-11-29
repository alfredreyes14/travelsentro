-- Travel documents (passport copies, visa papers) without Messenger or
-- email (29 Nov 2026). The privacy policy promises they are kept only until
-- the trip or visa application is finished; this makes it automatic.
--
-- (1) contact_documents.kind -- 'contract' (B2B contracts, as before) or
--     'travel'. Same table, so the existing read/upload/delete permissions,
--     the 5-minute download links and erase_contact's file clean-up all
--     cover travel documents with no second copy of those rules.
-- (2) contacts.trip_end_date -- travel documents are deleted 30 days after
--     it by the nightly clean-up (lib/privacy/erase.ts).
-- (3) document_requests -- a private upload link staff send a customer.
--     Only a SHA-256 of the link's secret is stored. Valid 7 days, up to
--     20 files, and staff can turn it off. The public upload page uses the
--     service role after checking the link, so customers need no login.
-- (4) Activity log: requesting documents, a customer upload, and the
--     nightly deletion of travel documents.

-- ============================================================================
-- (2) trip end date
-- ============================================================================
alter table public.contacts add column trip_end_date date;

-- ============================================================================
-- (3) document_requests
-- ============================================================================
create table public.document_requests (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  disabled_at timestamptz,
  upload_count int not null default 0 check (upload_count >= 0),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);

create index document_requests_contact_id_idx on public.document_requests (contact_id, created_at desc);

alter table public.document_requests enable row level security;

create policy "leads read document_requests" on public.document_requests
  for select to authenticated
  using (public.has_module_permission(auth.uid(), 'leads', 'read'));

create policy "leads update add document_requests" on public.document_requests
  for insert to authenticated
  with check (public.has_module_permission(auth.uid(), 'leads', 'update'));

-- Turning a link off. upload_count is changed only by the service role.
create policy "leads update change document_requests" on public.document_requests
  for update to authenticated
  using (public.has_module_permission(auth.uid(), 'leads', 'update'))
  with check (public.has_module_permission(auth.uid(), 'leads', 'update'));

-- ============================================================================
-- (1) contact_documents.kind
-- ============================================================================
alter table public.contact_documents
  add column kind text not null default 'contract' check (kind in ('contract', 'travel')),
  add column request_id uuid references public.document_requests(id) on delete set null,
  -- True when the customer uploaded it through their link.
  add column uploaded_by_customer boolean not null default false;

create index contact_documents_travel_idx on public.contact_documents (contact_id) where kind = 'travel';

-- Counts one upload against a link, atomically, so 20 files at once can't
-- go over the limit. False when the link is used up, off or expired.
create or replace function public.use_document_request(p_request_id uuid, p_max int)
returns boolean
language sql
security definer
set search_path = public
as $$
  with used as (
    update document_requests
    set upload_count = upload_count + 1
    where id = p_request_id
      and disabled_at is null
      and expires_at > now()
      and upload_count < p_max
    returning 1
  )
  select exists (select 1 from used);
$$;

revoke execute on function public.use_document_request(uuid, int) from public, anon, authenticated;
grant execute on function public.use_document_request(uuid, int) to service_role;

-- Travel documents whose trip ended more than p_days ago (Manila date).
create or replace function public.list_expired_travel_documents(p_days int default 30, p_limit int default 500)
returns table (id uuid, contact_id uuid, storage_key text)
language sql
stable
security definer
set search_path = public
as $$
  select d.id, d.contact_id, d.storage_key
  from contact_documents d
  join contacts c on c.id = d.contact_id
  where d.kind = 'travel'
    and c.trip_end_date is not null
    and c.trip_end_date + p_days < (now() at time zone 'Asia/Manila')::date
  order by c.trip_end_date
  limit p_limit;
$$;

revoke execute on function public.list_expired_travel_documents(int, int) from public, anon, authenticated;
grant execute on function public.list_expired_travel_documents(int, int) to service_role;

-- ============================================================================
-- (4) activity log actions
-- ============================================================================
alter table public.activity_log drop constraint activity_log_action_check;
alter table public.activity_log add constraint activity_log_action_check check (action in (
  'view_lead',
  'download_document',
  'download_statement',
  'bulk_email',
  'bulk_sms',
  'delete_lead',
  'auto_cleanup',
  'request_documents',
  'customer_upload',
  'travel_documents_cleanup'
));

-- log_activity() from 20261129120000, plus request_documents.
create or replace function public.log_activity(
  p_action text,
  p_contact_ids uuid[],
  p_details jsonb default '{}'::jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_active boolean;
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select name, is_active into v_name, v_active from profiles where id = auth.uid();
  if not coalesce(v_active, false) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  -- Deletions, clean-ups and customer uploads are logged by the database or
  -- the service role, never by a staff session.
  if p_action not in (
    'view_lead', 'download_document', 'download_statement', 'bulk_email', 'bulk_sms', 'request_documents'
  ) then
    raise exception 'unknown action' using errcode = '22023';
  end if;

  if p_action = 'view_lead' and exists (
    select 1 from activity_log a
    where a.actor_id = auth.uid()
      and a.action = 'view_lead'
      and a.contact_ids = coalesce(p_contact_ids, '{}')
      and a.created_at > now() - interval '10 minutes'
  ) then
    return;
  end if;

  insert into activity_log (actor_id, actor_name, action, contact_ids, details)
  values (auth.uid(), v_name, p_action, coalesce(p_contact_ids, '{}'), coalesce(p_details, '{}'::jsonb));
end;
$$;
