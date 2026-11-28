-- Closes five database functions that anyone with the public (anon) key
-- could call directly, skipping the app's own checks. Found in the
-- 23 Nov 2026 security check against staging.
--
-- Service role only (the server calls them after its own checks):
--   * get_notification_recipients() -- listed every admin/staff email.
--       Caller: lib/crm/notify-staff.ts.
--   * record_inquiry() -- added leads without the inquiry form's Zod
--       validation and honeypot. Caller: app/api/inquiries/route.ts.
--   * set_contact_opted_out() -- unsubscribed any contact by id, without
--       the signed link. Caller: app/unsubscribe/page.tsx, after the HMAC
--       check.
--
-- Signed-in only (RLS policies call them, so `authenticated` keeps them):
--   * is_admin(uuid) -- told a visitor whether an account id is an admin.
--   * has_module_permission(uuid, text, text) -- same, plus each account's
--       per-module permissions.
--   No policy that applies to anon calls either one, so anon reads of
--   public content (packages, FAQs, ...) are unaffected.
--
-- Postgres grants EXECUTE to PUBLIC by default, and Supabase also grants
-- anon/authenticated directly, so both are revoked. Data is untouched.

revoke execute on function public.get_notification_recipients()
  from public, anon, authenticated;
grant execute on function public.get_notification_recipients()
  to service_role;

revoke execute on function public.record_inquiry(uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.record_inquiry(uuid, text, text, text, text, uuid)
  to service_role;

revoke execute on function public.set_contact_opted_out(uuid)
  from public, anon, authenticated;
grant execute on function public.set_contact_opted_out(uuid)
  to service_role;

revoke execute on function public.is_admin(uuid)
  from public, anon;
grant execute on function public.is_admin(uuid)
  to authenticated, service_role;

revoke execute on function public.has_module_permission(uuid, text, text)
  from public, anon;
grant execute on function public.has_module_permission(uuid, text, text)
  to authenticated, service_role;
