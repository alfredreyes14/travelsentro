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
-- (3) Cleanup. An earlier version of this migration (20261118120000) added
--     "active staff can read ..." policies and is_staff(). Where it ran, those
--     policies would let any active staff member read every lead, bypassing
--     module permissions. Remove them if present.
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

-- ============================================================================
-- (3) Cleanup of the earlier version's policies
-- ============================================================================
drop policy if exists "active staff can read all contacts" on public.contacts;
drop policy if exists "active staff can read all inquiries" on public.inquiries;
drop policy if exists "active staff can read all messages" on public.messages;
drop policy if exists "active staff can read contact documents" on public.contact_documents;
drop policy if exists "active staff can read contact logs" on public.contact_logs;
drop policy if exists "active staff can read message clicks" on public.message_clicks;
drop policy if exists "active staff can read follow-up settings" on public.follow_up_settings;
drop policy if exists "active staff can read messenger threads" on public.messenger_threads;
drop policy if exists "active staff can read stage phrases" on public.messenger_stage_phrases;
drop policy if exists "active staff can read messenger sync state" on public.messenger_sync_state;
drop policy if exists "active staff can read meta lead sync runs" on public.meta_lead_sync_runs;

drop function if exists public.is_staff();
