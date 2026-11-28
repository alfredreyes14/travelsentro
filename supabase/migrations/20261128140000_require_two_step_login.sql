-- Two-step login (TOTP) for every admin and staff account (stage 3 of the
-- security roadmap; decided 28 Nov 2026: admins and staff, enforced
-- immediately).
--
-- A password alone now gives a session that can read and change nothing.
-- Supabase marks a session "aal1" after the password and "aal2" after the
-- 6-digit code from an authenticator app, in the access token's `aal`
-- claim. Every RLS policy and permission-checked RPC that guards private
-- data goes through is_admin() or has_module_permission() (checked against
-- staging's full schema on 28 Nov 2026), so both now also require the
-- caller's session to be aal2. That covers:
--   * every lead/CRM, quote, statement, voucher, message and settings table
--   * admin/staff writes to packages, content, events, partners, FAQs
--   * link_messenger_thread, add_lead_from_chat, mark_follow_ups_sent and
--     the other RPCs that check permissions themselves
--
-- Unchanged:
--   * public read policies (published packages, FAQs, ...) -- they don't
--     call either function, so visitors are unaffected
--   * a user reading their own profiles row (needed while setting up the
--     authenticator app)
--   * the service role (server jobs, webhooks), which bypasses RLS
--
-- The app enforces the same rule (lib/auth/dal.ts sends aal1 sessions to
-- /admin/mfa/setup or /admin/mfa/verify); this is the database's own copy
-- of it, so a stolen password can't be used against the API directly.
-- CREATE OR REPLACE keeps the existing grants (authenticated + service_role).

create or replace function public.is_admin(uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result boolean;
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    return false;
  end if;

  select is_active and role = 'admin' into result from profiles where id = uid;
  return coalesce(result, false);
end;
$$;

create or replace function public.has_module_permission(uid uuid, module text, action text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result boolean;
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    return false;
  end if;

  select is_active and (role = 'admin' or coalesce(permissions -> module -> action = 'true'::jsonb, false))
  into result
  from profiles
  where id = uid;

  return coalesce(result, false);
end;
$$;
