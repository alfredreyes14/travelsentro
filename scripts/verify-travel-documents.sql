-- Checks supabase/migrations/20261130140000_travel_document_uploads.sql
-- against a LOCAL Supabase database: who can make and see upload links, the
-- link's limits, and which travel documents the nightly job deletes. Runs
-- in one transaction and is rolled back. Any failed check raises. Checks
-- look only at this script's own rows, so data left by other tests is fine.
--
--   supabase start
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f scripts/verify-travel-documents.sql

begin;

create function pg_temp.check(ok boolean, label text) returns void
language plpgsql as $$
begin
  if not ok then raise exception 'FAILED: %', label; end if;
  raise notice 'ok: %', label;
end;
$$;

create function pg_temp.as_user(u uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000e1', 'editor@travel.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000e2', 'viewer@travel.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000e3', 'nobody@travel.test', 'authenticated', 'authenticated');
update profiles set is_active = true, name = 'Editor', permissions = '{"leads": {"read": true, "update": true}}'
  where id = '00000000-0000-0000-0000-0000000000e1';
update profiles set is_active = true, permissions = '{"leads": {"read": true}}'
  where id = '00000000-0000-0000-0000-0000000000e2';
update profiles set is_active = true, permissions = '{}'
  where id = '00000000-0000-0000-0000-0000000000e3';

insert into contacts (id, name, email, client_type, trip_end_date) values
  ('00000000-0000-0000-0000-00000000d001', 'Trip Over', 'over@travel.test', 'b2c', current_date - 31),
  ('00000000-0000-0000-0000-00000000d002', 'Trip Recent', 'recent@travel.test', 'b2c', current_date - 29),
  ('00000000-0000-0000-0000-00000000d003', 'No Date', 'nodate@travel.test', 'b2c', null),
  ('00000000-0000-0000-0000-00000000d004', 'Company', 'co@travel.test', 'b2b', current_date - 400);
insert into contact_documents (contact_id, kind, file_name, storage_key, content_type, size_bytes) values
  ('00000000-0000-0000-0000-00000000d001', 'travel', 'passport.jpg', 'contacts/d001/a.jpg', 'image/jpeg', 10),
  ('00000000-0000-0000-0000-00000000d002', 'travel', 'passport.jpg', 'contacts/d002/a.jpg', 'image/jpeg', 10),
  ('00000000-0000-0000-0000-00000000d003', 'travel', 'passport.jpg', 'contacts/d003/a.jpg', 'image/jpeg', 10),
  ('00000000-0000-0000-0000-00000000d004', 'contract', 'contract.pdf', 'contacts/d004/a.pdf', 'application/pdf', 10);

select pg_temp.check(
  (select array_agg(storage_key) from list_expired_travel_documents(30) where storage_key like 'contacts/d00_/%') = array['contacts/d001/a.jpg'],
  'only travel documents more than 30 days after the trip are due (not contracts, not undated)');
select pg_temp.check(
  (select count(*) from list_expired_travel_documents(30)
   where storage_key in ('contacts/d002/a.jpg', 'contacts/d003/a.jpg', 'contacts/d004/a.pdf')) = 0,
  'day 29, no trip date and B2B contracts are kept');

select pg_temp.check(
  (select kind from contact_documents where storage_key = 'contacts/d004/a.pdf') = 'contract',
  'existing documents stay contracts');

-- ---------------------------------------------------------------------------
-- Who can make and see upload links
-- ---------------------------------------------------------------------------
set local role authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into document_requests (id, contact_id, token_hash, expires_at, created_by_name)
  values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d002', 'hash-1', now() + interval '7 days', 'Editor');
select pg_temp.check((select count(*) from document_requests where contact_id = '00000000-0000-0000-0000-00000000d002') = 1, 'Leads Edit can create and see a link');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.check((select count(*) from document_requests where contact_id = '00000000-0000-0000-0000-00000000d002') = 1, 'Leads View can see links');
do $$ begin
  insert into document_requests (contact_id, token_hash, expires_at)
    values ('00000000-0000-0000-0000-00000000d002', 'hash-2', now() + interval '7 days');
  raise exception 'FAILED: Leads View could create a link';
exception when insufficient_privilege then raise notice 'ok: Leads View cannot create a link';
end $$;
update document_requests set disabled_at = now() where contact_id = '00000000-0000-0000-0000-00000000d002';
select pg_temp.check((select disabled_at is null from document_requests where contact_id = '00000000-0000-0000-0000-00000000d002'), 'Leads View cannot turn a link off');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.check((select count(*) from document_requests) = 0, 'no Leads permission: sees no links');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'aal1');
select pg_temp.check((select count(*) from document_requests) = 0, 'password-only session sees no links');

do $$ begin
  perform use_document_request('00000000-0000-0000-0000-00000000f001', 20);
  raise exception 'FAILED: staff could count uploads';
exception when insufficient_privilege then raise notice 'ok: use_document_request is service-role only';
end $$;
do $$ begin
  perform list_expired_travel_documents(30);
  raise exception 'FAILED: staff could list expired documents';
exception when insufficient_privilege then raise notice 'ok: list_expired_travel_documents is service-role only';
end $$;

-- Activity log: staff may log a request, not a customer upload or clean-up.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select log_activity('request_documents', array['00000000-0000-0000-0000-00000000d002'::uuid]);
do $$ begin
  perform log_activity('customer_upload', '{}');
  raise exception 'FAILED: staff could log a customer upload';
exception when invalid_parameter_value then raise notice 'ok: customer uploads cannot be faked by staff';
end $$;

set local role anon;
select pg_temp.check((select count(*) from document_requests) = 0, 'the public key sees no links');

reset role;
select pg_temp.check(
  (select count(*) from activity_log where action = 'request_documents' and actor_name = 'Editor'
     and contact_ids = array['00000000-0000-0000-0000-00000000d002'::uuid]) = 1,
  'link request logged with the staff member');

-- ---------------------------------------------------------------------------
-- Link limits
-- ---------------------------------------------------------------------------
update document_requests set upload_count = 19 where id = '00000000-0000-0000-0000-00000000f001';
select pg_temp.check(use_document_request('00000000-0000-0000-0000-00000000f001', 20), '20th file accepted');
select pg_temp.check(not use_document_request('00000000-0000-0000-0000-00000000f001', 20), '21st file refused');

insert into document_requests (id, contact_id, token_hash, expires_at) values
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d002', 'hash-3', now() - interval '1 minute'),
  ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000d002', 'hash-4', now() + interval '7 days');
update document_requests set disabled_at = now() where id = '00000000-0000-0000-0000-00000000f003';
select pg_temp.check(not use_document_request('00000000-0000-0000-0000-00000000f002', 20), 'expired link refused');
select pg_temp.check(not use_document_request('00000000-0000-0000-0000-00000000f003', 20), 'turned-off link refused');

-- ---------------------------------------------------------------------------
-- Deleting a customer removes their links and travel files
-- ---------------------------------------------------------------------------
select pg_temp.check(
  (select erase_contact_as('00000000-0000-0000-0000-00000000d002', null, 'test', 'delete_lead') -> 'storage_keys')
    = '["contacts/d002/a.jpg"]'::jsonb,
  'erasing a customer returns their travel files to delete');
select pg_temp.check((select count(*) from document_requests where contact_id = '00000000-0000-0000-0000-00000000d002') = 0,
  'their upload links go with them');

rollback;
