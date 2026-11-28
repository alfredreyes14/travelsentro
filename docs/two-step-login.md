# Two-step login (admins and staff)

Every TravelSentro admin and staff account needs a password **and** a
6-digit code from an authenticator app (Google Authenticator, Microsoft
Authenticator, 1Password, …). Turned on 28 Nov 2026 for everyone, with no
grace period.

## Signing in
1. Email and password, as before.
2. First time only: **Set up two-step login**. Scan the QR code with the
   app (or type the setup key), then enter the code it shows.
3. Every later sign-in: enter the current code from the app.

Until step 2 or 3 is done, the account can't see or change any data, in the
admin panel or through the database API.

## Lost or replaced phone
- **Staff member or one of several admins:** another admin opens
  **Users**, picks the account's **⋯** menu → **Reset two-step login**.
  Confirm it's really them first (in person or by phone). Their next
  sign-in sets the app up again.
- **No admin can sign in** (e.g. the only admin lost their phone): someone
  with the project's service-role key runs, from the repo with `.env.local`
  pointing at the right project:

  ```bash
  npm run reset:two-step-login -- admin@example.com          # shows what it would do
  npm run reset:two-step-login -- admin@example.com --apply  # removes the app
  ```

  The same can be done in the Supabase dashboard: Authentication → Users →
  the user → remove the MFA factor.

Tip: having two admins means one can always reset the other.

## How it's enforced
- `lib/auth/dal.ts` (`requireTwoStep()`, used by `getProfile()`) sends
  password-only sessions to `/admin/mfa/setup` or `/admin/mfa/verify`.
- `supabase/migrations/20261128140000_require_two_step_login.sql`:
  `is_admin()` and `has_module_permission()`, which every private-data RLS
  policy uses, return false unless the session's `aal` claim is `aal2`.
- The code is checked from the browser, not the server: Supabase requires
  the challenge and the verify to come from the same IP address.
