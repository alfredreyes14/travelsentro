-- Checks supabase/migrations/20261129130000_match_leads_on_all_contact_details.sql
-- against a LOCAL Supabase database: leads added by hand and leads from
-- Facebook (lead forms, Messenger) end up as one lead. Runs in one
-- transaction and is rolled back. Any failed check raises.
--
--   supabase start
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f scripts/verify-lead-matching.sql

begin;

create function pg_temp.check(ok boolean, label text) returns void
language plpgsql as $$
begin
  if not ok then raise exception 'FAILED: %', label; end if;
  raise notice 'ok: %', label;
end;
$$;

create function pg_temp.as_user(u uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000b1', 'creator@match.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000b2', 'reader@match.test', 'authenticated', 'authenticated');
update profiles set is_active = true, permissions = '{"leads": {"read": true, "create": true}}'
  where id = '00000000-0000-0000-0000-0000000000b1';
update profiles set is_active = true, permissions = '{"leads": {"read": true}}'
  where id = '00000000-0000-0000-0000-0000000000b2';

-- ---------------------------------------------------------------------------
-- phone_key
-- ---------------------------------------------------------------------------
select pg_temp.check(phone_key('+63 917 123 4567') = '9171234567', 'phone_key: +63 format');
select pg_temp.check(phone_key('0917-123-4567') = '9171234567', 'phone_key: 09 format');
select pg_temp.check(phone_key('12345') is null, 'phone_key: too short is null');

-- ---------------------------------------------------------------------------
-- Facebook lead forms match "other" emails and phones
-- ---------------------------------------------------------------------------
insert into contacts (id, name, email, other_emails) values
  ('00000000-0000-0000-0000-00000000c001', 'Ben Cruz', 'ben.work@match.test',
   '[{"label":"Personal","value":"Ben@Match.test"}]');
select pg_temp.check(
  (select contact_id from record_meta_lead('m-1', 'ben@match.test', 'Ben', null, 'hi'))
    = '00000000-0000-0000-0000-00000000c001',
  'Meta lead joins the lead that has its email under other emails');

insert into contacts (id, name, email, other_phones) values
  ('00000000-0000-0000-0000-00000000c002', 'Dina Lim', 'dina@match.test',
   '[{"label":"Mobile","value":"+63 918 222 3333"}]');
select pg_temp.check(
  (select contact_id from record_meta_lead('m-2', null, 'Dina', '09182223333', 'hi'))
    = '00000000-0000-0000-0000-00000000c002',
  'Meta lead joins the lead that has its phone under other phones');

-- A lead whose MAIN email matches wins over one with it as an other email.
insert into contacts (id, name, email, created_at) values
  ('00000000-0000-0000-0000-00000000c003', 'Main Email', 'shared@match.test', now());
insert into contacts (id, name, email, other_emails, created_at) values
  ('00000000-0000-0000-0000-00000000c004', 'Other Email', 'x@match.test',
   '[{"label":"Old","value":"shared@match.test"}]', now() - interval '1 year');
select pg_temp.check(
  (select contact_id from record_meta_lead('m-3', 'shared@match.test', 'S', null, 'hi'))
    = '00000000-0000-0000-0000-00000000c003',
  'main email wins over an older lead''s other email');

select pg_temp.check(
  (select count(*) from contacts where email like '%@match.test') = 4,
  'no duplicate leads created');

-- ---------------------------------------------------------------------------
-- Messenger chats match "other" phones too
-- ---------------------------------------------------------------------------
select pg_temp.check(
  (select contact_id from record_messenger_inbound('psid-m1', 'Dina', 'my number 09182223333', '{}', array['9182223333']))
    = '00000000-0000-0000-0000-00000000c002',
  'chat with the number from other phones links to the lead');

-- ---------------------------------------------------------------------------
-- find_duplicate_contact (Add / Edit Lead form)
-- ---------------------------------------------------------------------------
insert into contacts (id, name, phone) values
  ('00000000-0000-0000-0000-00000000c005', 'Ana Reyes', '+63 917 555 0101');

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');

select pg_temp.check(
  (select contact_id = '00000000-0000-0000-0000-00000000c005' and matched_on = 'phone'
   from find_duplicate_contact('{}', array['0917-555-0101'])),
  'adding a lead with a Facebook lead''s phone (other format) is caught');
select pg_temp.check(
  (select contact_id = '00000000-0000-0000-0000-00000000c001' and matched_on = 'email'
   from find_duplicate_contact(array['BEN@match.test'], '{}')),
  'adding a lead with another lead''s other email is caught');
select pg_temp.check(
  (select count(*) from find_duplicate_contact('{}', array['09175550101'], '00000000-0000-0000-0000-00000000c005')) = 0,
  'editing a lead doesn''t match itself');
select pg_temp.check(
  (select count(*) from find_duplicate_contact(array['new@match.test'], array['09990000000'])) = 0,
  'a new person is not a duplicate');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  perform find_duplicate_contact(array['ben@match.test'], '{}');
  raise exception 'FAILED: view-only staff could look up contacts';
exception when insufficient_privilege then raise notice 'ok: needs Leads Create or Edit';
end $$;

do $$ begin
  perform contacts_with_details(array['ben@match.test'], '{}');
  raise exception 'FAILED: contacts_with_details callable by staff';
exception when insufficient_privilege then raise notice 'ok: contacts_with_details is service-role only';
end $$;

rollback;
