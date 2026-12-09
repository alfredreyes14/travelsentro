-- Payment reminders for SOAs.
--
-- (1) statements.reminders_paused -- staff can stop automatic reminders
--     for one SOA (e.g. the customer arranged to pay later). Manual
--     reminders still work.
-- (2) statement_emails gains kind 'reminder', plus the due date and step
--     the reminder was for. The daily job (lib/payment-reminders) reads
--     these to send each step at most once per due date:
--       before -- 1 to 3 days before the due date
--       due    -- on the due date (or up to 2 days after, if a run was missed)
--       after  -- 3 to 10 days after the due date
--       manual -- sent by staff from the dashboard or the SOA page
-- (3) emails_sent_last_day() -- every email logged in the last 24 hours:
--     CRM messages (follow-ups, staff emails) and SOA emails (statements,
--     receipts, reminders). The Resend free tier's 100/day limit counts
--     them all; until now the SOA emails were left out of the count.

-- ============================================================================
-- (1) pause switch
-- ============================================================================
alter table public.statements
  add column reminders_paused boolean not null default false;

-- ============================================================================
-- (2) reminder log
-- ============================================================================
alter table public.statement_emails
  drop constraint statement_emails_kind_check;

alter table public.statement_emails
  add constraint statement_emails_kind_check
    check (kind in ('statement', 'receipt', 'reminder')),
  add column reminder_due_date date,
  add column reminder_step text
    check (reminder_step is null or reminder_step in ('before', 'due', 'after', 'manual')),
  add constraint statement_emails_reminder_fields check (
    (kind = 'reminder') = (reminder_due_date is not null and reminder_step is not null)
  );

create index statement_emails_reminder_idx
  on public.statement_emails (statement_id, reminder_due_date, reminder_step)
  where kind = 'reminder';

create index statement_emails_created_at_idx on public.statement_emails (created_at);

-- ============================================================================
-- (3) emails_sent_last_day()
-- ============================================================================
-- SECURITY DEFINER so the count is complete whatever the caller can read
-- (staff without SOA View would otherwise see no SOA emails). It returns a
-- number only.
create function public.emails_sent_last_day()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (
    (select count(*) from messages
      where channel = 'email' and created_at > now() - interval '24 hours')
    + (select count(*) from statement_emails
      where created_at > now() - interval '24 hours')
  )::integer;
$$;

revoke execute on function public.emails_sent_last_day() from public, anon;
grant execute on function public.emails_sent_last_day() to authenticated, service_role;
