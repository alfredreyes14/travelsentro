-- Follow-up log: shows admins whether follow-ups are going out.
--
-- (1) messages.failure_reason -- why a send failed (the email/SMS provider's
--     error), so it can be read in the admin panel, not just Vercel logs.
--     Redacted by the app before saving (no email addresses / phone numbers).
-- (2) follow_up_runs -- one row per daily automatic run
--     (app/api/cron/follow-ups): when it ran, how many follow-ups were due,
--     sent and failed, or why it was skipped. A row stuck at 'running' means
--     the run was killed before it finished.
--
-- Admin-read-only. Rows are written by the cron with the service role only.
-- Additive only.

-- ============================================================================
-- (1) messages.failure_reason
-- ============================================================================
alter table public.messages add column failure_reason text;

-- ============================================================================
-- (2) follow_up_runs
-- ============================================================================
create table public.follow_up_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'running'
    check (status in ('running', 'success', 'partial', 'failed', 'skipped')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- Contacts whose next follow-up was due (capped at daily_limit).
  due integer not null default 0,
  sent integer not null default 0,
  failed integer not null default 0,
  daily_limit integer,
  skipped_reason text check (skipped_reason in ('disabled', 'quota')),
  -- Why the whole run failed (redacted).
  error text
);

create index follow_up_runs_started_at_idx on public.follow_up_runs (started_at desc);

alter table public.follow_up_runs enable row level security;

create policy "admins read follow-up runs" on public.follow_up_runs
  for select to authenticated
  using (public.is_admin((select auth.uid())));

revoke all on public.follow_up_runs from anon;
