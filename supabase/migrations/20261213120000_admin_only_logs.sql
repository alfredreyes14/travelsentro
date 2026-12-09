-- The Logs page (/admin/logs) is admin-only, so its data is too.
--
-- meta_lead_sync_runs was readable by anyone with Leads View (policy
-- "leads read meta_lead_sync_runs", 20261119120000_module_crud_permissions.sql).
-- Now only admins can read it, like activity_log and follow_up_runs.
--
-- Writes are unchanged: the sync writes with the service role, which RLS
-- doesn't apply to.
--
-- Rows older than 30 days in all three log tables are deleted by the nightly
-- clean-up cron (lib/logs/retention.ts), with the service role.

drop policy if exists "leads read meta_lead_sync_runs" on public.meta_lead_sync_runs;

create policy "admins read meta lead sync runs" on public.meta_lead_sync_runs
  for select to authenticated
  using (public.is_admin((select auth.uid())));
