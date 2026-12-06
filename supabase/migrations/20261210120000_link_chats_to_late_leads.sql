-- Messenger chats -> Meta ad leads that reach the CRM after the chat.
--
-- Meta ad leads were pulled into the CRM once a day, but chats are read
-- every 15 minutes. The lead form's first Messenger message (it carries the
-- customer's email and phone) was read while the lead wasn't in the CRM
-- yet, so it matched no one; later messages ("4 pax po") carry no contact
-- details, so the chat never linked and the lead stayed at New instead of
-- moving to Inquiry when the customer replied.
--
-- With the 15-minute lead import (/api/cron/messenger-sync) most leads now
-- arrive before their chat is read. For the rest:
--
-- (1) messenger_threads.contact_keys: SHA-256 hashes of the emails and
--     phone numbers seen in a chat that isn't linked yet -- never the
--     details themselves. Kept 14 days (the lead import re-reads 7), and
--     cleared once the chat is linked.
-- (2) record_messenger_inbound() also matches a chat by those keys, so any
--     later message links it. That message is a reply, not the form's
--     message, so it moves New/Lost -> Inquiry as usual.
-- (3) A new inquiry (the Meta lead import, the website form) links the one
--     waiting chat whose keys match the contact. If the customer wrote
--     again after giving their details, the lead moves New -> Inquiry.
-- (4) meta_lead_sync_runs.trigger 'auto': the 15-minute import, logged only
--     when it saves a lead or fails.
--
-- Replaces record_messenger_inbound() from
-- 20261202120000_match_leads_on_all_contact_details; matching still goes
-- through contacts_with_details() (main and other emails/phones).

-- ============================================================================
-- (1) Hashed contact details per chat
-- ============================================================================
alter table public.messenger_threads
  add column contact_keys text[] not null default '{}',
  -- When the latest message carrying contact details was sent.
  add column contact_keys_seen_at timestamptz;

create index messenger_threads_contact_keys_idx
  on public.messenger_threads using gin (contact_keys)
  where contact_id is null;

create function public.chat_contact_key(p_kind text, p_value text)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(sha256(convert_to(p_kind || ':' || p_value, 'UTF8')), 'hex');
$$;

-- Keys for the emails and phone keys (last 10 digits) found in a message.
create function public.chat_contact_keys(p_emails text[], p_phone_keys text[])
returns text[]
language sql
immutable
set search_path = public
as $$
  select coalesce(array_agg(distinct k.key order by k.key), '{}')
  from (
    select public.chat_contact_key('e', lower(trim(e))) as key
    from unnest(coalesce(p_emails, '{}')) e
    where nullif(trim(e), '') is not null
    union all
    select public.chat_contact_key('p', p)
    from unnest(coalesce(p_phone_keys, '{}')) p
    where p ~ '^\d{10}$'
  ) k;
$$;

-- The same keys for a contact's emails and phones, main and other.
create function public.contact_chat_keys(p_contact_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select public.chat_contact_keys(
    array(
      select v from (
        select c.email as v
        union all
        select e ->> 'value' from jsonb_array_elements(c.other_emails) e
      ) emails
      where nullif(trim(v), '') is not null
    ),
    array(
      select public.phone_key(v) from (
        select c.phone as v
        union all
        select p ->> 'value' from jsonb_array_elements(c.other_phones) p
      ) phones
      where public.phone_key(v) is not null
    )
  )
  from contacts c
  where c.id = p_contact_id;
$$;

revoke execute on function public.chat_contact_key(text, text) from public, anon, authenticated;
revoke execute on function public.chat_contact_keys(text[], text[]) from public, anon, authenticated;
revoke execute on function public.contact_chat_keys(uuid) from public, anon, authenticated;

-- Run by /api/cron/messenger-sync.
create function public.forget_old_chat_contact_keys()
returns integer
language sql
security definer
set search_path = public
as $$
  with cleared as (
    update messenger_threads
    set contact_keys = '{}', contact_keys_seen_at = null
    where contact_keys_seen_at < now() - interval '14 days'
       or (contact_id is not null and contact_keys <> '{}')
    returning 1
  )
  select count(*)::integer from cleared;
$$;

revoke execute on function public.forget_old_chat_contact_keys() from public, anon, authenticated;
grant execute on function public.forget_old_chat_contact_keys() to service_role;

-- ============================================================================
-- (2) record_messenger_inbound() -- a customer wrote to the Page.
--
-- Saves the chat for staff. A chat not linked yet links to the one contact
-- whose email or phone appears in this message or an earlier one (the lead
-- form's first message carries both). The message that brings the details
-- is the form, not a reply, so it moves nothing. Any other message is a
-- reply: a B2C contact at New or Lost moves to Inquiry -- unless the
-- message is older than the contact's current stage (a reply read late
-- must not undo a stage staff or the automation set since).
-- p_phone_keys are the last 10 digits of each phone number in the text.
-- Safe to call twice for the same message.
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
  v_keys text[] := public.chat_contact_keys(p_emails, p_phone_keys);
  v_stored_keys text[];
  v_linked boolean := false;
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
    -- Kept for a lead that reaches the CRM after this message.
    if cardinality(v_keys) > 0 then
      update messenger_threads t
      set contact_keys = array(select distinct k from unnest(t.contact_keys || v_keys) k order by k),
          contact_keys_seen_at = greatest(t.contact_keys_seen_at, p_sent_at)
      where t.psid = p_psid;
    end if;

    select t.contact_keys into v_stored_keys
    from messenger_threads t
    where t.psid = p_psid and t.contact_keys_seen_at > now() - interval '14 days';

    -- This message's details, then those of earlier messages.
    select array_agg(distinct x.id) into v_candidates
    from (
      select m.contact_id as id
      from public.contacts_with_details(
        array(select lower(e) from unnest(coalesce(p_emails, '{}')) e),
        coalesce(p_phone_keys, '{}')
      ) m
      union
      select c.id
      from contacts c
      where cardinality(coalesce(v_stored_keys, '{}')) > 0
        and c.messenger_psid is null
        and public.contact_chat_keys(c.id) && v_stored_keys
    ) x
    join contacts c on c.id = x.id
    where c.messenger_psid is null;

    if coalesce(array_length(v_candidates, 1), 0) <> 1
       or not public.link_messenger_psid(v_candidates[1], p_psid) then
      return query select null::uuid, false, null::text;
      return;
    end if;

    v_contact_id := v_candidates[1];
    v_linked := true;
    update messenger_threads
    set contact_keys = '{}', contact_keys_seen_at = null
    where psid = p_psid;
  end if;

  perform public.fill_contact_details_from_chat(v_contact_id, p_emails, p_phone_keys);

  -- The message that brought the contact details (the lead form's) isn't
  -- a reply.
  if v_linked and cardinality(v_keys) > 0 then
    return query select v_contact_id, true, null::text;
    return;
  end if;

  select c.stage, c.client_type, c.stage_changed_at
  into v_stage, v_type, v_stage_changed_at
  from contacts c where c.id = v_contact_id;

  if v_type = 'b2c' and v_stage in ('new', 'lost') and p_sent_at > v_stage_changed_at then
    update contacts set stage = 'inquiry', stage_changed_at = p_sent_at where id = v_contact_id;
    return query select v_contact_id, v_linked, 'inquiry'::text;
    return;
  end if;

  return query select v_contact_id, v_linked, null::text;
end;
$$;

revoke execute on function public.record_messenger_inbound(text, text, text, text[], text[], text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_messenger_inbound(text, text, text, text[], text[], text, timestamptz)
  to service_role;

-- ============================================================================
-- (3) A new inquiry links the chat waiting for its contact.
-- ============================================================================
-- Returns the chat's psid when one was linked. Links only when exactly one
-- unlinked chat matches the contact (main or other emails/phones), and
-- that chat's details match no other contact (the same rule as
-- record_messenger_inbound()).
create function public.link_waiting_chat(p_contact_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contact contacts%rowtype;
  v_keys text[];
  v_psids text[];
  v_thread messenger_threads%rowtype;
begin
  select * into v_contact from contacts where id = p_contact_id;
  if not found or v_contact.messenger_psid is not null then
    return null;
  end if;

  v_keys := public.contact_chat_keys(p_contact_id);
  if cardinality(v_keys) = 0 then
    return null;
  end if;

  select array_agg(t.psid) into v_psids
  from messenger_threads t
  where t.contact_id is null
    and t.contact_keys && v_keys
    and t.contact_keys_seen_at > now() - interval '14 days';

  if coalesce(array_length(v_psids, 1), 0) <> 1 then
    return null;
  end if;

  select * into v_thread from messenger_threads where psid = v_psids[1] for update;

  if exists (
    select 1 from contacts c
    where c.id <> p_contact_id
      and c.messenger_psid is null
      and public.contact_chat_keys(c.id) && v_thread.contact_keys
  ) then
    return null;
  end if;

  if not public.link_messenger_psid(p_contact_id, v_thread.psid) then
    return null;
  end if;

  update messenger_threads
  set contact_keys = '{}', contact_keys_seen_at = null, ignored_at = null
  where psid = v_thread.psid;

  -- They wrote again after giving their details: that's a reply.
  if v_thread.last_inbound_at > v_thread.contact_keys_seen_at then
    update contacts
    set stage = 'inquiry'
    where id = p_contact_id and client_type = 'b2c' and stage = 'new';
  end if;

  return v_thread.psid;
end;
$$;

revoke execute on function public.link_waiting_chat(uuid) from public, anon, authenticated;

-- Never blocks saving the inquiry. Named to run after
-- inquiries_queue_meta_sync (same-event triggers run in name order), so
-- Meta gets the lead's "New lead" event before its "Inquiry".
create function public.link_waiting_chat_on_inquiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.link_waiting_chat(new.contact_id);
  exception when others then
    raise warning 'link_waiting_chat failed for inquiry %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.link_waiting_chat_on_inquiry() from public, anon, authenticated;

create trigger inquiries_relink_messenger_chat
  after insert on public.inquiries
  for each row execute function public.link_waiting_chat_on_inquiry();

-- ============================================================================
-- (4) The 15-minute lead import in the sync log
-- ============================================================================
alter table public.meta_lead_sync_runs
  drop constraint meta_lead_sync_runs_trigger_check;
alter table public.meta_lead_sync_runs
  add constraint meta_lead_sync_runs_trigger_check
  check (trigger in ('cron', 'auto', 'manual'));
