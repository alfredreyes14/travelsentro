-- Checks supabase/migrations/20261129120000_customer_privacy.sql against a
-- LOCAL Supabase database: erasing a customer, the Meta re-import block, the
-- activity log's permissions, and the clean-up candidate rules. Everything
-- runs in one transaction and is rolled back. Any failed check raises.
--
-- Checks look only at this script's own rows, so data left by other tests
-- is fine.
--
--   supabase start
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f scripts/verify-customer-privacy.sql

begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000d1', 'admin@privacy.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000d2', 'staff@privacy.test', 'authenticated', 'authenticated');

update profiles set is_active = true, role = 'admin', name = 'Privacy Admin'
  where id = '00000000-0000-0000-0000-0000000000d1';
update profiles set is_active = true, name = 'Privacy Staff',
  permissions = '{"leads": {"read": true, "update": true, "delete": true}, "quotes": {"read": true}, "soa": {"read": true}}'
  where id = '00000000-0000-0000-0000-0000000000d2';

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

-- A customer with something in every linked table.
insert into contacts (id, name, email, phone, client_type, stage, messenger_psid)
  values ('00000000-0000-0000-0000-00000000e001', 'Erase Me', 'erase-me@privacy.test', '09171234567', 'b2b', 'lost', 'psid-erase');
insert into inquiries (contact_id, request_id, message, source, external_id)
  values ('00000000-0000-0000-0000-00000000e001', gen_random_uuid(), 'hi', 'meta_lead_ad', 'leadgen-erase-1');
insert into messages (id, contact_id, channel, body, status)
  values ('00000000-0000-0000-0000-00000000e101', '00000000-0000-0000-0000-00000000e001', 'email', 'hello', 'sent');
insert into message_clicks (contact_id, message_id, target)
  values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000e101', 'messenger');
insert into contact_logs (contact_id, channel) values ('00000000-0000-0000-0000-00000000e001', 'call');
insert into contact_documents (contact_id, file_name, storage_key, content_type, size_bytes)
  values ('00000000-0000-0000-0000-00000000e001', 'contract.pdf', 'contacts/e001/doc.pdf', 'application/pdf', 10);
insert into messenger_threads (psid, name, contact_id, last_snippet)
  values ('psid-erase', 'Erase Me', '00000000-0000-0000-0000-00000000e001', 'my passport no is');
insert into quotes (id, contact_id, title, customer_name, price_per_pax, duration_label)
  values ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e001', 'Quote', 'Erase Me', 100, '3D2N');
insert into statements (id, contact_id, bill_to_name, issue_date, kind, original_no, file_storage_key, file_name, file_content_type, file_size_bytes)
  values ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e001', 'Erase Me', current_date, 'previous', 'OLD-1', 'soa/e301.pdf', 'soa.pdf', 'application/pdf', 10);
insert into statement_emails (statement_id, sent_to, subject, status)
  values ('00000000-0000-0000-0000-00000000e301', 'Erase-Me@privacy.test', 'SOA', 'sent'),
         ('00000000-0000-0000-0000-00000000e301', 'billing@company.test', 'SOA', 'sent');
insert into vouchers (title, type, value_label, contact_id)
  values ('Voucher', 'digital', '10%', '00000000-0000-0000-0000-00000000e001');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Who may erase
-- ---------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
do $$ begin
  perform erase_contact('00000000-0000-0000-0000-00000000e001');
  raise exception 'FAILED: staff with Leads Delete could erase a customer';
exception when insufficient_privilege then raise notice 'ok: staff (even with Leads Delete) cannot erase';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1', 'aal1');
do $$ begin
  perform erase_contact('00000000-0000-0000-0000-00000000e001');
  raise exception 'FAILED: password-only admin could erase';
exception when insufficient_privilege then raise notice 'ok: admin without the 6-digit code cannot erase';
end $$;

do $$ begin
  perform erase_contact_as('00000000-0000-0000-0000-00000000e001', null, null, 'auto_cleanup');
  raise exception 'FAILED: signed-in user could call erase_contact_as';
exception when insufficient_privilege then raise notice 'ok: erase_contact_as is service-role only';
end $$;

-- ---------------------------------------------------------------------------
-- Erase: everything goes, quotes included; statements are anonymized
-- ---------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
create temp table erase_result as
  select erase_contact('00000000-0000-0000-0000-00000000e001') as r;

reset role;

select pg_temp.check((select count(*) from contacts where id = '00000000-0000-0000-0000-00000000e001') = 0, 'contact removed');
select pg_temp.check((select count(*) from inquiries where contact_id = '00000000-0000-0000-0000-00000000e001') = 0, 'inquiries removed');
select pg_temp.check((select count(*) from messages where id = '00000000-0000-0000-0000-00000000e101') = 0, 'messages removed');
select pg_temp.check((select count(*) from message_clicks where contact_id = '00000000-0000-0000-0000-00000000e001') = 0, 'message clicks removed');
select pg_temp.check((select count(*) from contact_logs where contact_id = '00000000-0000-0000-0000-00000000e001') = 0, 'contact logs removed');
select pg_temp.check((select count(*) from contact_documents where contact_id = '00000000-0000-0000-0000-00000000e001') = 0, 'document rows removed');
select pg_temp.check((select count(*) from messenger_threads where psid = 'psid-erase') = 0, 'Messenger chat row removed');
select pg_temp.check((select count(*) from quotes where id = '00000000-0000-0000-0000-00000000e201') = 0, 'quote deleted');
select pg_temp.check(
  (select deleted_at is not null and contact_id is null and bill_to_name = 'Erased customer'
     and original_no is null and file_storage_key is null
   from statements where id = '00000000-0000-0000-0000-00000000e301'),
  'statement anonymized and soft-deleted, never removed (20261208120000)');
select pg_temp.check((select count(*) from statement_emails where statement_id = '00000000-0000-0000-0000-00000000e301') = 0, 'statement email history deleted');
select pg_temp.check((select count(*) from vouchers where title = 'Voucher' and contact_id is null) = 1, 'voucher unlinked, not blocking');
select pg_temp.check(
  (select r -> 'storage_keys' from erase_result) = '["contacts/e001/doc.pdf", "soa/e301.pdf"]'::jsonb,
  'returns the document and statement files to delete');
select pg_temp.check(
  (select (r -> 'counts' ->> 'quotes')::int = 1 and (r -> 'counts' ->> 'statements')::int = 1 from erase_result),
  'counts deleted quotes and statements');

select pg_temp.check(
  (select count(*) from activity_log
   where action = 'delete_lead'
     and contact_ids = array['00000000-0000-0000-0000-00000000e001'::uuid]
     and actor_id = '00000000-0000-0000-0000-0000000000d1'
     and actor_name = 'Privacy Admin') = 1,
  'deletion logged with the admin as actor');
select pg_temp.check(
  (select details::text not like '%Erase%' and details::text not like '%@%' from activity_log
   where action = 'delete_lead' and contact_ids = array['00000000-0000-0000-0000-00000000e001'::uuid]),
  'log entry holds no name or email');

-- ---------------------------------------------------------------------------
-- The Meta lead sync doesn't bring them back
-- ---------------------------------------------------------------------------
select pg_temp.check(
  (select contact_id is null and not is_new
   from record_meta_lead('leadgen-erase-1', 'erase-me@privacy.test', 'Erase Me', null, 'hi')),
  'erased Meta lead is skipped by record_meta_lead');
select pg_temp.check((select count(*) from contacts where email = 'erase-me@privacy.test') = 0, 'erased Meta lead not re-created');
select pg_temp.check(
  (select is_new from record_meta_lead('leadgen-new-1', 'erase-me@privacy.test', 'Erase Me', null, 'again')),
  'a NEW Meta lead from the same person is still recorded');
select pg_temp.check(
  (select count(*) from erased_meta_leads where leadgen_id_hash = meta_lead_hash('leadgen-erase-1')) = 1
  and (select count(*) from erased_meta_leads where leadgen_id_hash = 'leadgen-erase-1') = 0,
  'only a hash of the lead id is stored');

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.check(
  erase_contact('00000000-0000-0000-0000-00000000e001') is null,
  'erasing a missing contact returns null');

-- ---------------------------------------------------------------------------
-- Activity log permissions
-- ---------------------------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
select log_activity('view_lead', array['00000000-0000-0000-0000-00000000e001'::uuid]);
select log_activity('view_lead', array['00000000-0000-0000-0000-00000000e001'::uuid]);
select pg_temp.check((select count(*) from activity_log) = 0, 'staff cannot read the activity log');

do $$ begin
  insert into activity_log (action) values ('view_lead');
  raise exception 'FAILED: staff inserted into activity_log directly';
exception when insufficient_privilege then raise notice 'ok: no direct inserts';
end $$;

do $$ begin
  perform log_activity('delete_lead', '{}');
  raise exception 'FAILED: log_activity accepted delete_lead';
exception when invalid_parameter_value then raise notice 'ok: deletions cannot be faked through log_activity';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2', 'aal1');
do $$ begin
  perform log_activity('view_lead', '{}');
  raise exception 'FAILED: password-only session could log';
exception when insufficient_privilege then raise notice 'ok: password-only session cannot log';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.check(
  (select count(*) from activity_log where action = 'view_lead' and actor_name = 'Privacy Staff'
     and contact_ids = array['00000000-0000-0000-0000-00000000e001'::uuid]) = 1,
  'admin reads the log; repeat view within 10 minutes recorded once');

update activity_log set actor_name = 'x' where contact_ids && array['00000000-0000-0000-0000-00000000e001'::uuid, '00000000-0000-0000-0000-00000000f001'::uuid];
delete from activity_log where contact_ids && array['00000000-0000-0000-0000-00000000e001'::uuid, '00000000-0000-0000-0000-00000000f001'::uuid];
select pg_temp.check((select count(*) from activity_log where actor_name <> 'x' and contact_ids && array['00000000-0000-0000-0000-00000000e001'::uuid, '00000000-0000-0000-0000-00000000f001'::uuid]) = 2, 'nobody can edit or delete log entries');

-- ---------------------------------------------------------------------------
-- Privacy settings
-- ---------------------------------------------------------------------------
update privacy_settings set lost_lead_retention_months = 12;
select pg_temp.check((select lost_lead_retention_months from privacy_settings) = 12, 'admin sets the retention period');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
update privacy_settings set lost_lead_retention_months = 3;
select pg_temp.check((select count(*) from privacy_settings) = 0, 'staff cannot read privacy settings');

do $$ begin
  perform list_cleanup_candidates(12);
  raise exception 'FAILED: staff could list clean-up candidates';
exception when insufficient_privilege then raise notice 'ok: candidates are service-role only';
end $$;

reset role;
select pg_temp.check((select lost_lead_retention_months from privacy_settings) = 12, 'staff update had no effect');

-- ---------------------------------------------------------------------------
-- Clean-up candidates
-- ---------------------------------------------------------------------------
insert into contacts (id, name, email, stage, stage_changed_at) values
  ('00000000-0000-0000-0000-00000000f001', 'Old Lost', 'old-lost@privacy.test', 'lost', now() - interval '13 months'),
  ('00000000-0000-0000-0000-00000000f002', 'Recent Lost', 'recent-lost@privacy.test', 'lost', now() - interval '2 months'),
  ('00000000-0000-0000-0000-00000000f003', 'Old Won', 'old-won@privacy.test', 'new', now() - interval '13 months'),
  ('00000000-0000-0000-0000-00000000f004', 'Lost Re-inquired', 'reinquired@privacy.test', 'lost', now() - interval '13 months'),
  ('00000000-0000-0000-0000-00000000f005', 'Lost Chatting', 'chatting@privacy.test', 'lost', now() - interval '13 months');
-- The stage trigger stamps stage_changed_at only when the stage changes, so
-- the values above stick.
insert into inquiries (contact_id, request_id, message)
  values ('00000000-0000-0000-0000-00000000f004', gen_random_uuid(), 'back again');
insert into messenger_threads (psid, contact_id, last_inbound_at)
  values ('psid-chatting', '00000000-0000-0000-0000-00000000f005', now() - interval '1 day');

select pg_temp.check(
  (select array_agg(x) from list_cleanup_candidates(12, 10000) as x
   where x::text like '00000000-0000-0000-0000-00000000f00_') = array['00000000-0000-0000-0000-00000000f001'::uuid],
  'only a lead Lost for 12+ months with no recent inquiry, message or chat is a candidate');
select pg_temp.check((select count(*) from list_cleanup_candidates(null)) = 0, 'no period = no candidates');

select erase_contact_as('00000000-0000-0000-0000-00000000f001', null, 'Automatic clean-up', 'auto_cleanup');
select pg_temp.check(
  (select count(*) from activity_log where action = 'auto_cleanup' and actor_id is null
     and contact_ids = array['00000000-0000-0000-0000-00000000f001'::uuid]) = 1,
  'clean-up erases and logs');

-- ---------------------------------------------------------------------------
-- Sales SOAs are kept without the name (20261201120000, 20261201150000)
-- ---------------------------------------------------------------------------
insert into contacts (id, name, email) values
  ('00000000-0000-0000-0000-00000000a501', 'Sale Customer', 'sale@privacy.test');
insert into statements (id, contact_id, bill_to_name, bill_to_details, remarks, issue_date, kind, original_no,
                        file_storage_key, file_name, file_content_type, file_size_bytes, status) values
  ('00000000-0000-0000-0000-00000000a511', '00000000-0000-0000-0000-00000000a501', 'Sale Customer', '123 Street',
   'Paid via GCash 0917', current_date, 'previous', 'OLD-S1', 'statements/a511.pdf', 'soa.pdf', 'application/pdf', 10, 'confirmed');
insert into statements (id, contact_id, bill_to_name, issue_date, status) values
  ('00000000-0000-0000-0000-00000000a512', '00000000-0000-0000-0000-00000000a501', 'Sale Customer', current_date, 'issued'),
  ('00000000-0000-0000-0000-00000000a513', '00000000-0000-0000-0000-00000000a501', 'Sale Customer', current_date, 'issued'),
  ('00000000-0000-0000-0000-00000000a514', '00000000-0000-0000-0000-00000000a501', 'Sale Customer', current_date, 'confirmed'),
  ('00000000-0000-0000-0000-00000000a515', '00000000-0000-0000-0000-00000000a501', 'Sale Customer', current_date, 'cancelled');
-- a514: confirmed, then cancelled (confirmed_at stays). a515: cancelled
-- without ever being confirmed. a513: never confirmed, but has a receipt.
update statements set status = 'cancelled' where id = '00000000-0000-0000-0000-00000000a514';
insert into receipts (statement_id, receipt_date, amount, reference, purpose) values
  ('00000000-0000-0000-0000-00000000a513', current_date, 100, 'GCash 0917 ref', 'Downpayment for Sale Customer'),
  ('00000000-0000-0000-0000-00000000a514', current_date, 200, null, null);
insert into statement_emails (statement_id, sent_to, subject, status)
  values ('00000000-0000-0000-0000-00000000a511', 'sale@privacy.test', 'Your SOA', 'sent');

create temp table sale_erase as
  select erase_contact_as('00000000-0000-0000-0000-00000000a501', null, 'test', 'delete_lead') as r;

select pg_temp.check(
  (select array_agg(id::text order by id) from statements
   where id::text like '00000000-0000-0000-0000-00000000a51_' and deleted_at is null)
    = array['00000000-0000-0000-0000-00000000a511', '00000000-0000-0000-0000-00000000a513', '00000000-0000-0000-0000-00000000a514'],
  'kept: confirmed, confirmed-then-cancelled and receipted; soft-deleted: never-confirmed issued and cancelled');
select pg_temp.check(
  (select count(*) from statements where id::text like '00000000-0000-0000-0000-00000000a51_') = 5,
  'no statement is removed for good');
select pg_temp.check(
  (select bool_and(bill_to_name = 'Erased customer' and contact_id is null)
   from statements where id::text like '00000000-0000-0000-0000-00000000a51_'),
  'every kept SOA has no name');
select pg_temp.check(
  (select status = 'cancelled' and confirmed_at is not null from statements where id = '00000000-0000-0000-0000-00000000a514'),
  'the cancelled sale keeps its history');
select pg_temp.check(
  (select count(*) from receipts where statement_id in
     ('00000000-0000-0000-0000-00000000a513', '00000000-0000-0000-0000-00000000a514')) = 2,
  'receipts kept, so the AR numbering has no gaps');
select pg_temp.check(
  (select bool_and(reference is null and purpose is null and amount > 0) from receipts
   where statement_id in ('00000000-0000-0000-0000-00000000a513', '00000000-0000-0000-0000-00000000a514')),
  'kept receipts keep their amounts but lose the reference and "for" note');
select pg_temp.check(
  (select amount_paid = 100 from statements where id = '00000000-0000-0000-0000-00000000a513'),
  'a kept SOA''s paid amount still comes from its receipts');
select pg_temp.check(
  (select contact_id is null and bill_to_name = 'Erased customer' and bill_to_details is null and remarks is null
     and original_no is null and file_storage_key is null and status = 'confirmed'
   from statements where id = '00000000-0000-0000-0000-00000000a511'),
  'the kept sale has no name, details, notes, original no. or file, and is still confirmed');
select pg_temp.check(
  (select count(*) from statement_emails where statement_id = '00000000-0000-0000-0000-00000000a511') = 0,
  'its email history (with their address) is deleted');
select pg_temp.check(
  (select r -> 'storage_keys' from sale_erase) = '["statements/a511.pdf"]'::jsonb,
  'the kept sale''s attached file is returned for deletion');
select pg_temp.check(
  (select (r -> 'counts' ->> 'statements_kept')::int = 3 and (r -> 'counts' ->> 'statements')::int = 2 from sale_erase),
  'counts: 3 kept, 2 deleted');
select pg_temp.check(
  (select count(*) from statements where bill_to_name = 'Sale Customer' or remarks like '%0917%') = 0,
  'nothing with the customer''s name or number is left');

rollback;
