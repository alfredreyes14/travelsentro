-- Lead data hardening. Runs after 20261119120000_module_crud_permissions,
-- which already makes every lead read policy require an active profile
-- (has_module_permission() checks is_active). This closes the two gaps left:
--
-- (1) New accounts start inactive. handle_new_user() still created every new
--     auth user as an active staff member. New profiles now start inactive;
--     only an admin (actions/users.ts createAccount) or the seed script turns
--     them on.
--
-- (2) No more public-key shortcuts. record_inquiry(),
--     get_notification_recipients() and set_contact_opted_out() were callable
--     by anyone holding the public anon key, which let a caller:
--       - write leads while skipping the form's validation and spam checks,
--       - list every staff email address,
--       - unsubscribe any contact by id without the signed link.
--     They are now callable by the service role only; the server code that
--     uses them does its checks first.
--
-- Data is untouched. Existing profiles keep their current is_active value.

-- ============================================================================
-- (1) New accounts start inactive
-- ============================================================================
alter table profiles alter column is_active set default false;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role, is_active)
  values (new.id, new.email, 'staff', false);
  return new;
end;
$$;

-- ============================================================================
-- (2) Service-role-only RPCs
-- ============================================================================
revoke execute on function public.record_inquiry(uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.record_inquiry(uuid, text, text, text, text, uuid)
  to service_role;

revoke execute on function public.get_notification_recipients()
  from public, anon, authenticated;
grant execute on function public.get_notification_recipients()
  to service_role;

revoke execute on function public.set_contact_opted_out(uuid)
  from public, anon, authenticated;
grant execute on function public.set_contact_opted_out(uuid)
  to service_role;
