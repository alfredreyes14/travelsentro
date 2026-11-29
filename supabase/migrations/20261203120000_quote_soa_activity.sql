-- Quotes and SOA emails in a lead's Activity, and SOA emails count as contact.
--
-- (1) quotes.contact_linked_at / contact_linked_by_name -- when a quote was
--     linked to its contact, and by whom. Set by a trigger whenever
--     contact_id changes (creating a quote for a contact counts as linking
--     it); cleared on unlink. The Activity timeline shows "Quote linked" at
--     this date, not the date the quote was made.
-- (2) contact_last_soa_email_at() -- the latest SOA email sent to a contact.
--     SECURITY DEFINER so "Last contact" is the same for every staff member
--     who can see the lead, even without SOA View (statement_emails is
--     readable only with SOA View). Returns a date only, never the email.
-- (3) contact_last_activity -- a sent SOA email now counts as a contact.
-- (4) list_due_follow_ups() -- an SOA email sent in the last day holds the
--     automatic follow-up, like a panel email/SMS or a logged contact.
--
-- Additive only.

-- ============================================================================
-- (1) quotes: when linked, and by whom
-- ============================================================================
alter table quotes
  add column contact_linked_at timestamptz,
  add column contact_linked_by_name text;

-- Quotes linked before this change: the real link date wasn't kept, so the
-- quote's own creation date stands in.
update quotes set contact_linked_at = created_at where contact_id is not null;

create function public.set_quote_contact_linked()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.contact_id is not distinct from old.contact_id then
    return new;
  end if;

  if new.contact_id is null then
    new.contact_linked_at := null;
    new.contact_linked_by_name := null;
  else
    new.contact_linked_at := now();
    new.contact_linked_by_name := null;
    if auth.uid() is not null then
      select coalesce(nullif(trim(p.name), ''), p.email)
      into new.contact_linked_by_name
      from profiles p
      where p.id = auth.uid();
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.set_quote_contact_linked() from public, anon, authenticated;

create trigger quotes_set_contact_linked
  before insert or update of contact_id on quotes
  for each row execute function public.set_quote_contact_linked();

-- ============================================================================
-- (2) contact_last_soa_email_at()
-- ============================================================================
create function public.contact_last_soa_email_at(p_contact_id uuid)
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  -- Only for the server (service role) and staff who can see leads (or
  -- SOAs); everyone else gets nothing.
  if not (
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    or public.has_module_permission(auth.uid(), 'leads', 'read')
    or public.has_module_permission(auth.uid(), 'soa', 'read')
  ) then
    return null;
  end if;

  return (
    select max(e.created_at)
    from statement_emails e
    join statements s on s.id = e.statement_id
    where s.contact_id = p_contact_id
      and e.status = 'sent'
  );
end;
$$;

revoke execute on function public.contact_last_soa_email_at(uuid) from public, anon;
grant execute on function public.contact_last_soa_email_at(uuid) to authenticated;

-- ============================================================================
-- (3) contact_last_activity: + SOA emails
-- ============================================================================
create or replace view contact_last_activity
with (security_invoker = true) as
select
  c.id as contact_id,
  (select max(i.created_at) from inquiries i where i.contact_id = c.id) as last_inquiry_at,
  -- greatest() ignores nulls.
  greatest(
    (select max(m.created_at) from messages m
      where m.contact_id = c.id and m.status = 'sent'),
    (select max(l.contacted_at) from contact_logs l where l.contact_id = c.id),
    public.contact_last_soa_email_at(c.id)
  ) as last_contacted_at
from contacts c;

revoke all on contact_last_activity from anon;
grant select on contact_last_activity to authenticated;

-- ============================================================================
-- (4) list_due_follow_ups(): as in 20261117120000, plus the SOA email check.
-- ============================================================================
create or replace function public.list_due_follow_ups(
  p_gap_days integer[],
  p_max_lead_age_days integer,
  p_limit integer,
  p_backlog_days integer default 21
)
returns table (
  contact_id uuid,
  name text,
  email text,
  sequence text,
  next_step integer,
  package_name text
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.id,
    c.name,
    c.email,
    fp.sequence,
    fp.sent_count + 1,
    (
      select p.name
      from inquiries i
      join packages p on p.id = i.package_id
      where i.contact_id = c.id
      order by i.created_at desc
      limit 1
    )
  from contacts c
  join follow_up_progress fp on fp.contact_id = c.id
  cross join follow_up_settings s
  left join messenger_threads t on t.psid = c.messenger_psid
  where c.client_type = 'b2c'
    and (
      c.stage = 'quotation'
      or (c.stage = 'new' and exists (select 1 from inquiries i where i.contact_id = c.id))
    )
    and c.opted_out = false
    and nullif(trim(coalesce(c.email, '')), '') is not null
    and (
      fp.sent_count > 0
      or (
        c.stage_changed_at > s.launched_at
        and c.stage_changed_at >= now() - make_interval(days => p_max_lead_age_days)
      )
      or (
        c.stage_changed_at <= s.launched_at
        and coalesce(
          (select max(i.created_at) from inquiries i where i.contact_id = c.id),
          c.created_at
        ) >= s.launched_at - make_interval(days => p_backlog_days)
      )
    )
    and fp.clicked = false
    and fp.failed_count < 3
    and fp.sent_count < coalesce(array_length(p_gap_days, 1), 0)
    and greatest(
          coalesce(fp.last_sent_at, c.stage_changed_at),
          coalesce(t.last_inbound_at, '-infinity'::timestamptz)
        )
      <= now() - make_interval(days => p_gap_days[fp.sent_count + 1])
         + interval '12 hours'
    and not exists (
      select 1 from messages m
      where m.contact_id = c.id
        and m.created_at > now() - interval '1 day'
    )
    and not exists (
      select 1 from contact_logs l
      where l.contact_id = c.id
        and l.contacted_at > now() - interval '1 day'
    )
    -- An SOA emailed in the last day (same rule as above).
    and not exists (
      select 1 from statement_emails e
      join statements st on st.id = e.statement_id
      where st.contact_id = c.id
        and e.status = 'sent'
        and e.created_at > now() - interval '1 day'
    )
  order by c.stage_changed_at desc
  limit p_limit;
$$;
