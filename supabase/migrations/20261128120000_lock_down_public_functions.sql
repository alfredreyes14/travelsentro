-- Stops anyone with the public (anon) key from asking about staff accounts.
-- Found in the 23 Nov 2026 security check against staging.
--
--   * is_admin(uuid) -- told a visitor whether an account id is an admin.
--   * has_module_permission(uuid, text, text) -- same, plus each account's
--       per-module permissions.
--
-- Signed-in users keep EXECUTE: RLS policies call both functions as the
-- querying user. No policy that applies to anon calls either one, so anon
-- reads of public content (packages, FAQs, ...) are unaffected.
--
-- Postgres grants EXECUTE to PUBLIC by default, and Supabase also grants
-- anon directly, so both are revoked. Data is untouched.
--
-- record_inquiry(), get_notification_recipients() and
-- set_contact_opted_out() were already made service-role only by
-- 20261120120000_lead_data_hardening.

revoke execute on function public.is_admin(uuid)
  from public, anon;
grant execute on function public.is_admin(uuid)
  to authenticated, service_role;

revoke execute on function public.has_module_permission(uuid, text, text)
  from public, anon;
grant execute on function public.has_module_permission(uuid, text, text)
  to authenticated, service_role;
