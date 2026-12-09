-- Log retention, as written down in docs/data-retention-policy.md.
--
-- (1) privacy_settings.last_cleanup_erased_at -- when the nightly clean-up
--     last deleted a lead. The Data Clean-up page showed this from the
--     activity log, which is now trimmed, so it lives here instead. Written
--     by the clean-up with the service role.
-- (2) follow_up_log -- the Logs page's "Every follow-up" list. Each row is a
--     follow-up message plus last_follow_up_at: the newest follow-up to the
--     same lead. The page hides a lead's follow-ups once that is more than
--     30 days ago. The longest wait between two follow-ups is 10 days, so by
--     then the lead's follow-up cycle is over. Nothing is deleted: the
--     messages stay in the lead's history and keep driving the follow-up
--     steps.
--
-- Additive only.

-- ============================================================================
-- (1) privacy_settings.last_cleanup_erased_at
-- ============================================================================
alter table public.privacy_settings add column last_cleanup_erased_at timestamptz;

update public.privacy_settings
set last_cleanup_erased_at = (
  select max(created_at) from public.activity_log where action = 'auto_cleanup'
)
where id;

-- ============================================================================
-- (2) follow_up_log
-- ============================================================================
-- security_invoker: readers see what RLS lets them see on messages and
-- contacts. The Logs page is admin-only.
create view public.follow_up_log
with (security_invoker = true) as
select
  m.id,
  m.created_at,
  m.contact_id,
  m.channel,
  m.subject,
  m.status,
  m.failure_reason,
  m.sent_by,
  m.sent_by_name,
  m.follow_up_sequence,
  m.follow_up_step,
  m.click_count,
  c.name as contact_name,
  max(m.created_at) over (partition by m.contact_id) as last_follow_up_at
from public.messages m
left join public.contacts c on c.id = m.contact_id
where m.kind = 'follow_up';

grant select on public.follow_up_log to authenticated, service_role;
revoke select on public.follow_up_log from anon;
