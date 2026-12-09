-- A new Meta ad lead's stage starts when the customer filled in the form,
-- not when the CRM saved it.
--
-- The 15-minute run (/api/cron/messenger-sync) saves new leads, then reads
-- Messenger. record_messenger_inbound() moves New -> Inquiry only for a
-- reply sent after contacts.stage_changed_at (so a reply read late can't
-- undo a stage set since). A new lead's stage_changed_at defaulted to the
-- time it was saved, so a reply sent between the form and the save -- the
-- usual case -- counted as older than the lead, and the lead stayed at New.
--
-- record_meta_lead() now dates a new contact's stage_changed_at from the
-- form (p_created_at, never later than now). Existing contacts and leads
-- already in the CRM are unchanged; leads already stuck at New are left
-- for staff to move.
--
-- Function body is otherwise unchanged from
-- 20261202120000_match_leads_on_all_contact_details. CREATE OR REPLACE
-- keeps its grants (service role only).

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
    insert into contacts (email, name, phone, tags, stage_changed_at)
    values (
      p_email, p_name, p_phone, array[v_tag],
      least(coalesce(p_created_at, now()), now())
    )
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
