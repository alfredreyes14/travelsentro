-- Leads added by hand and leads that come in from Facebook should end up as
-- ONE lead. Found 29 Nov 2026:
--
--   * A lead's "other emails" / "other phones" were ignored when a Facebook
--     lead form or a Messenger chat came in, so a second lead was created
--     (or the chat stayed unmatched).
--   * Staff could add a lead by hand with the phone number of a lead that
--     came from Facebook. Two leads then share the number: the Messenger
--     check refuses to auto-link the chat (it needs exactly one match), and
--     the customer could get follow-ups twice.
--
-- (1) phone_key(): the last 10 digits, the key phones were already matched
--     on ("+63 917 123 4567" = "0917-123-4567").
-- (2) contacts_with_details(): the leads whose main OR other emails/phones
--     match. Used by everything below.
-- (3) record_meta_lead() and record_messenger_inbound() match through it.
-- (4) find_duplicate_contact(): the check the Add/Edit Lead form runs, so
--     a second lead with the same email or phone can't be added by hand.
--
-- Function bodies are otherwise unchanged from 20261129120000 (record_meta_lead)
-- and 20261117120000 (record_messenger_inbound).

-- ============================================================================
-- (1) phone_key
-- ============================================================================
create or replace function public.phone_key(p_phone text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 10
    then right(regexp_replace(p_phone, '\D', '', 'g'), 10)
  end;
$$;

-- ============================================================================
-- (2) contacts_with_details
-- ============================================================================
-- p_emails must be lowercase; p_phone_keys are phone_key() values.
create or replace function public.contacts_with_details(p_emails text[], p_phone_keys text[])
returns table (contact_id uuid, created_at timestamptz, matched_on text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.created_at,
    case
      when lower(c.email) = any (p_emails)
        or exists (
          select 1 from jsonb_array_elements(c.other_emails) e
          where lower(trim(e ->> 'value')) = any (p_emails)
        )
      then 'email'
      else 'phone'
    end
  from contacts c
  where lower(c.email) = any (p_emails)
     or exists (
       select 1 from jsonb_array_elements(c.other_emails) e
       where lower(trim(e ->> 'value')) = any (p_emails)
     )
     or public.phone_key(c.phone) = any (p_phone_keys)
     or exists (
       select 1 from jsonb_array_elements(c.other_phones) p
       where public.phone_key(p ->> 'value') = any (p_phone_keys)
     );
$$;

revoke execute on function public.contacts_with_details(text[], text[]) from public, anon, authenticated;
grant execute on function public.contacts_with_details(text[], text[]) to service_role;

-- ============================================================================
-- (3a) record_meta_lead: email (main, then other) first, then phone
-- ============================================================================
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

  -- Email first (main email wins over another lead's "other email"), then
  -- phone. Oldest lead wins a tie.
  if p_email is not null then
    select m.contact_id into v_contact_id
    from public.contacts_with_details(array[p_email], '{}') m
    join contacts c on c.id = m.contact_id
    order by (c.email = p_email) desc, m.created_at
    limit 1;
  end if;

  v_phone_key := public.phone_key(p_phone);
  if v_contact_id is null and v_phone_key is not null then
    select m.contact_id into v_contact_id
    from public.contacts_with_details('{}', array[v_phone_key]) m
    join contacts c on c.id = m.contact_id
    order by (public.phone_key(c.phone) = v_phone_key) desc, m.created_at
    limit 1;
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

-- ============================================================================
-- (3b) record_messenger_inbound: candidates include other emails/phones
-- ============================================================================
create or replace function public.record_messenger_inbound(
  p_psid text,
  p_name text,
  p_snippet text,
  p_emails text[],
  p_phone_keys text[],
  p_chat_link text default null,
  p_sent_at timestamptz default now()
)
returns table (contact_id uuid, linked_now boolean, moved_to text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contact_id uuid;
  v_candidates uuid[];
  v_stage text;
  v_type text;
  v_stage_changed_at timestamptz;
begin
  insert into messenger_threads (psid, name, last_inbound_at, last_snippet, chat_link)
  values (p_psid, nullif(trim(p_name), ''), p_sent_at, left(p_snippet, 100), p_chat_link)
  on conflict (psid) do update
  set name = coalesce(nullif(trim(excluded.name), ''), messenger_threads.name),
      chat_link = coalesce(excluded.chat_link, messenger_threads.chat_link),
      last_inbound_at = greatest(excluded.last_inbound_at, messenger_threads.last_inbound_at),
      last_snippet = case
        when messenger_threads.last_inbound_at is null
          or excluded.last_inbound_at >= messenger_threads.last_inbound_at
        then excluded.last_snippet
        else messenger_threads.last_snippet
      end;

  select c.id into v_contact_id from contacts c where c.messenger_psid = p_psid;

  if v_contact_id is null then
    select array_agg(distinct m.contact_id) into v_candidates
    from public.contacts_with_details(
      array(select lower(e) from unnest(coalesce(p_emails, '{}')) e),
      coalesce(p_phone_keys, '{}')
    ) m
    join contacts c on c.id = m.contact_id
    where c.messenger_psid is null;

    if coalesce(array_length(v_candidates, 1), 0) = 1
       and public.link_messenger_psid(v_candidates[1], p_psid) then
      perform public.fill_contact_details_from_chat(v_candidates[1], p_emails, p_phone_keys);
      return query select v_candidates[1], true, null::text;
      return;
    end if;

    return query select null::uuid, false, null::text;
    return;
  end if;

  perform public.fill_contact_details_from_chat(v_contact_id, p_emails, p_phone_keys);

  select c.stage, c.client_type, c.stage_changed_at
  into v_stage, v_type, v_stage_changed_at
  from contacts c where c.id = v_contact_id;

  if v_type = 'b2c' and v_stage in ('new', 'lost') and p_sent_at > v_stage_changed_at then
    update contacts set stage = 'inquiry', stage_changed_at = p_sent_at where id = v_contact_id;
    return query select v_contact_id, false, 'inquiry'::text;
    return;
  end if;

  return query select v_contact_id, false, null::text;
end;
$$;

-- ============================================================================
-- (4) find_duplicate_contact (Add / Edit Lead form)
-- ============================================================================
-- Another lead that already has one of these emails or phone numbers (main
-- or other), or NULL. matched_on says which, for the form's message.
create or replace function public.find_duplicate_contact(
  p_emails text[],
  p_phones text[],
  p_exclude uuid default null
) returns table (contact_id uuid, matched_on text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.has_module_permission(auth.uid(), 'leads', 'create')
          or public.has_module_permission(auth.uid(), 'leads', 'update')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  return query
  select m.contact_id, m.matched_on
  from public.contacts_with_details(
    array(select lower(trim(e)) from unnest(coalesce(p_emails, '{}')) e where trim(e) <> ''),
    array(select k from unnest(coalesce(p_phones, '{}')) p, public.phone_key(p) k where k is not null)
  ) m
  where m.contact_id is distinct from p_exclude
  order by (m.matched_on = 'email') desc, m.created_at
  limit 1;
end;
$$;

revoke execute on function public.find_duplicate_contact(text[], text[], uuid) from public, anon;
grant execute on function public.find_duplicate_contact(text[], text[], uuid) to authenticated, service_role;
