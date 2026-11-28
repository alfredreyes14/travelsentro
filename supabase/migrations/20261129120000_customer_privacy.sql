-- Customer privacy (security roadmap stage 4, 29 Nov 2026):
--
-- (1) Erasing a customer ("Delete this customer" on the lead page, and the
--     automatic clean-up of old Lost leads) in one transaction:
--       * the contact row, and through ON DELETE CASCADE its inquiries,
--         messages, message clicks, contact logs, document rows and pending
--         Meta stage events
--       * the linked Messenger chat row (name, last message preview)
--       * optionally its quotes and statements (kept by default: they are
--         sales and payment records; kept ones are unlinked, and the
--         customer's email is removed from a kept statement's email history)
--     The private files (contract documents, attached statement files) are
--     returned to the app, which deletes them from R2 after the commit.
--     vouchers.contact_id had no ON DELETE rule, which blocked deleting any
--     contact with a voucher; it now becomes NULL.
--
-- (2) erased_meta_leads -- a SHA-256 of each erased Meta lead ID, so the
--     daily Meta lead sync (which re-reads the last 7 days, and the import
--     script, up to ~90 days) doesn't bring an erased customer back. Hashes
--     only: nothing here identifies the person.
--
-- (3) activity_log -- who viewed, downloaded, deleted or bulk-messaged which
--     customers. Admin-read-only, append-only: no UPDATE or DELETE policy,
--     and rows are written only through log_activity() (which stamps the
--     caller's own id and name) or by the service role. Holds contact IDs,
--     never names, emails or phone numbers, so an entry about an erased
--     customer identifies no one.
--
-- (4) privacy_settings -- one row holding how many months a Lost lead is kept
--     before the daily clean-up erases it. NULL = clean-up off (the
--     default until an admin picks a period).

-- ============================================================================
-- (1a) vouchers no longer block deleting a contact
-- ============================================================================
alter table public.vouchers drop constraint vouchers_contact_id_fkey;
alter table public.vouchers
  add constraint vouchers_contact_id_fkey
  foreign key (contact_id) references public.contacts(id) on delete set null;

-- ============================================================================
-- (2) erased_meta_leads
-- ============================================================================
create table public.erased_meta_leads (
  leadgen_id_hash text primary key,
  erased_at timestamptz not null default now()
);

-- RLS on with no policies: only the service role and SECURITY DEFINER
-- functions below can read or write it.
alter table public.erased_meta_leads enable row level security;

create or replace function public.meta_lead_hash(p_leadgen_id text)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(sha256(convert_to(p_leadgen_id, 'UTF8')), 'hex');
$$;

-- record_meta_lead() from 20261114120000, plus one check at the top: a lead
-- whose customer was erased is skipped (returned as "not new", with no ids).
create or replace function public.record_meta_lead(
  p_leadgen_id text,
  p_email text,
  p_name text,
  p_phone text,
  p_message text,
  p_details jsonb default '{}'::jsonb,
  p_created_at timestamptz default now()
) returns table (contact_id uuid, inquiry_id uuid, is_new boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tag constant text := 'Meta Lead Ad';
  v_contact_id uuid;
  v_inquiry_id uuid;
  v_phone_key text;
begin
  if nullif(trim(coalesce(p_leadgen_id, '')), '') is null then
    raise exception 'p_leadgen_id is required';
  end if;

  if exists (
    select 1 from erased_meta_leads e
    where e.leadgen_id_hash = public.meta_lead_hash(p_leadgen_id)
  ) then
    return query select null::uuid, null::uuid, false;
    return;
  end if;

  p_email := nullif(lower(trim(coalesce(p_email, ''))), '');
  p_phone := nullif(trim(coalesce(p_phone, '')), '');
  p_name := coalesce(nullif(trim(coalesce(p_name, '')), ''), 'Facebook lead');

  if p_email is null and p_phone is null then
    raise exception 'a Meta lead needs an email or a phone number';
  end if;

  perform pg_advisory_xact_lock(hashtext('meta_lead:' || p_leadgen_id));

  select i.contact_id, i.id into v_contact_id, v_inquiry_id
  from inquiries i
  where i.external_id = p_leadgen_id;

  if v_inquiry_id is not null then
    update inquiries i
    set source_details = coalesce(p_details, '{}'::jsonb) || i.source_details
    where i.id = v_inquiry_id
      and not i.source_details ?& array(select jsonb_object_keys(coalesce(p_details, '{}'::jsonb)));
    return query select v_contact_id, v_inquiry_id, false;
    return;
  end if;

  if p_email is not null then
    select c.id into v_contact_id from contacts c where c.email = p_email;
  end if;

  if v_contact_id is null and p_phone is not null then
    v_phone_key := right(regexp_replace(p_phone, '\D', '', 'g'), 10);
    if length(v_phone_key) = 10 then
      select c.id into v_contact_id
      from contacts c
      where right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 10) = v_phone_key
      order by c.created_at
      limit 1;
    end if;
  end if;

  if v_contact_id is null then
    insert into contacts (email, name, phone, tags)
    values (p_email, p_name, p_phone, array[v_tag])
    returning id into v_contact_id;
  else
    update contacts c
    set name = case when coalesce(c.name, '') = '' then p_name else c.name end,
        phone = case when coalesce(c.phone, '') = '' then p_phone else c.phone end,
        email = case
          when c.email is null and p_email is not null
            and not exists (select 1 from contacts o where o.email = p_email)
          then p_email
          else c.email
        end,
        tags = case
          when exists (select 1 from unnest(c.tags) t where lower(t) = lower(v_tag))
          then c.tags
          else c.tags || v_tag
        end
    where c.id = v_contact_id;
  end if;

  insert into inquiries (
    contact_id, request_id, message, source, external_id, source_details, created_at
  )
  values (
    v_contact_id,
    gen_random_uuid(),
    coalesce(nullif(trim(coalesce(p_message, '')), ''), 'Submitted a Meta lead form'),
    'meta_lead_ad',
    p_leadgen_id,
    coalesce(p_details, '{}'::jsonb),
    coalesce(p_created_at, now())
  )
  returning id into v_inquiry_id;

  return query select v_contact_id, v_inquiry_id, true;
end;
$$;

-- CREATE OR REPLACE kept record_meta_lead's grants (service role only).
revoke execute on function public.meta_lead_hash(text) from public, anon, authenticated;
grant execute on function public.meta_lead_hash(text) to service_role;

-- ============================================================================
-- (3) activity_log
-- ============================================================================
create table public.activity_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- NULL for the automatic clean-up. Kept (as NULL) if the account goes.
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  action text not null check (action in (
    'view_lead',
    'download_document',
    'download_statement',
    'bulk_email',
    'bulk_sms',
    'delete_lead',
    'auto_cleanup'
  )),
  -- No foreign key on purpose: an entry outlives the customer it is about.
  contact_ids uuid[] not null default '{}',
  -- Counts and record ids only (document id, statement id, quotes kept...).
  details jsonb not null default '{}'::jsonb
);

create index activity_log_created_at_idx on public.activity_log (created_at desc);
create index activity_log_actor_idx on public.activity_log (actor_id, created_at desc);
create index activity_log_contact_ids_idx on public.activity_log using gin (contact_ids);

alter table public.activity_log enable row level security;

create policy "admins read the activity log" on public.activity_log
  for select to authenticated
  using (public.is_admin(auth.uid()));

-- The one write path for signed-in staff. The actor is always the caller,
-- so nobody can write an entry in someone else's name. Repeat views of the
-- same lead by the same person within 10 minutes are recorded once.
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

  -- Deletions and clean-ups are logged by erase_contact itself.
  if p_action not in ('view_lead', 'download_document', 'download_statement', 'bulk_email', 'bulk_sms') then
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

revoke execute on function public.log_activity(text, uuid[], jsonb) from public, anon;
grant execute on function public.log_activity(text, uuid[], jsonb) to authenticated, service_role;

-- ============================================================================
-- (1b) erase_contact
-- ============================================================================
-- Does the work; called by erase_contact() (an admin) and by the clean-up
-- job (service role). Returns NULL when the contact doesn't exist.
create or replace function public.erase_contact_as(
  p_contact_id uuid,
  p_delete_quotes boolean,
  p_delete_statements boolean,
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
  v_email text;
  v_document_keys text[];
  v_statement_keys text[];
  v_quotes int;
  v_statements int;
  v_counts jsonb;
begin
  if p_action not in ('delete_lead', 'auto_cleanup') then
    raise exception 'unknown action' using errcode = '22023';
  end if;

  select messenger_psid, lower(email) into v_psid, v_email
  from contacts where id = p_contact_id for update;
  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'inquiries', (select count(*) from inquiries where contact_id = p_contact_id),
    'messages', (select count(*) from messages where contact_id = p_contact_id),
    'contact_logs', (select count(*) from contact_logs where contact_id = p_contact_id),
    'documents', (select count(*) from contact_documents where contact_id = p_contact_id)
  ) into v_counts;

  select coalesce(array_agg(storage_key), '{}') into v_document_keys
  from contact_documents where contact_id = p_contact_id;

  insert into erased_meta_leads (leadgen_id_hash)
  select public.meta_lead_hash(external_id)
  from inquiries
  where contact_id = p_contact_id and source = 'meta_lead_ad' and external_id is not null
  on conflict (leadgen_id_hash) do nothing;

  delete from messenger_threads
  where contact_id = p_contact_id or (v_psid is not null and psid = v_psid);

  select count(*) into v_quotes from quotes where contact_id = p_contact_id;
  if p_delete_quotes then
    delete from quotes where contact_id = p_contact_id;
  end if;

  select count(*), coalesce(array_agg(file_storage_key) filter (where file_storage_key is not null), '{}')
  into v_statements, v_statement_keys
  from statements where contact_id = p_contact_id;
  if p_delete_statements then
    delete from statements where contact_id = p_contact_id;
  else
    v_statement_keys := '{}';
    -- A kept statement keeps its "emailed to" history, minus this
    -- customer's address.
    update statement_emails se
    set sent_to = '(removed)'
    from statements s
    where se.statement_id = s.id
      and s.contact_id = p_contact_id
      and v_email is not null
      and lower(se.sent_to) = v_email;
  end if;

  -- Cascades to inquiries, messages, message_clicks, contact_logs,
  -- contact_documents and meta_outbox; quotes, statements and vouchers left
  -- above are unlinked (ON DELETE SET NULL).
  delete from contacts where id = p_contact_id;

  v_counts := v_counts || jsonb_build_object(
    'quotes_deleted', case when p_delete_quotes then v_quotes else 0 end,
    'quotes_kept', case when p_delete_quotes then 0 else v_quotes end,
    'statements_deleted', case when p_delete_statements then v_statements else 0 end,
    'statements_kept', case when p_delete_statements then 0 else v_statements end
  );

  insert into activity_log (actor_id, actor_name, action, contact_ids, details)
  values (p_actor_id, p_actor_name, p_action, array[p_contact_id], v_counts);

  return jsonb_build_object(
    'counts', v_counts,
    'storage_keys', to_jsonb(v_document_keys || v_statement_keys)
  );
end;
$$;

revoke execute on function public.erase_contact_as(uuid, boolean, boolean, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.erase_contact_as(uuid, boolean, boolean, uuid, text, text)
  to service_role;

-- Admins only (and, through is_admin, only after the authenticator code).
create or replace function public.erase_contact(
  p_contact_id uuid,
  p_delete_quotes boolean default false,
  p_delete_statements boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select name into v_name from profiles where id = auth.uid();
  return public.erase_contact_as(
    p_contact_id, p_delete_quotes, p_delete_statements, auth.uid(), v_name, 'delete_lead'
  );
end;
$$;

revoke execute on function public.erase_contact(uuid, boolean, boolean) from public, anon;
grant execute on function public.erase_contact(uuid, boolean, boolean) to authenticated, service_role;

-- ============================================================================
-- (4) privacy_settings + clean-up candidates
-- ============================================================================
create table public.privacy_settings (
  id boolean primary key default true check (id),
  -- NULL = automatic clean-up off.
  lost_lead_retention_months int check (lost_lead_retention_months between 3 and 120),
  updated_at timestamptz not null default now(),
  updated_by_name text
);

insert into public.privacy_settings (id) values (true);

alter table public.privacy_settings enable row level security;

create policy "admins read privacy settings" on public.privacy_settings
  for select to authenticated
  using (public.is_admin(auth.uid()));

create policy "admins update privacy settings" on public.privacy_settings
  for update to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- Lost leads with nothing new for p_months: in Lost for that long, and no
-- inquiry, sent message, logged contact or Messenger message since. Oldest
-- first. Shared by the clean-up job and the admin page's preview count.
create or replace function public.list_cleanup_candidates(p_months int, p_limit int default 200)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.id
  from contacts c
  left join messenger_threads t on t.contact_id = c.id
  where p_months is not null
    and c.stage = 'lost'
    and c.stage_changed_at < now() - make_interval(months => p_months)
    and not exists (
      select 1 from inquiries i
      where i.contact_id = c.id and i.created_at >= now() - make_interval(months => p_months)
    )
    and not exists (
      select 1 from messages m
      where m.contact_id = c.id and m.created_at >= now() - make_interval(months => p_months)
    )
    and not exists (
      select 1 from contact_logs l
      where l.contact_id = c.id and l.contacted_at >= now() - make_interval(months => p_months)
    )
    and coalesce(greatest(t.last_inbound_at, t.last_outbound_at), '-infinity'::timestamptz)
        < now() - make_interval(months => p_months)
  order by c.stage_changed_at
  limit p_limit;
$$;

revoke execute on function public.list_cleanup_candidates(int, int) from public, anon, authenticated;
grant execute on function public.list_cleanup_candidates(int, int) to service_role;
