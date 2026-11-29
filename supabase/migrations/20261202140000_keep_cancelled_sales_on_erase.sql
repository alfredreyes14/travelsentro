-- Cancelled bookings are kept without the name too (decided 30 Nov 2026).
--
-- 20261201120000 kept only SOAs that are confirmed now, so deleting a
-- customer deleted a booking that was confirmed and later cancelled --
-- with its payments and Acknowledgement Receipt numbers, leaving gaps in
-- the AR numbering. A statement is now kept as a sales record, without
-- the customer's name, when it is confirmed, was ever confirmed
-- (confirmed_at stays set after a cancel), or has a receipt. The rest of
-- erase_contact_as() is unchanged from 20261201120000: what is removed
-- from a kept statement, and everything else about the customer.

create or replace function public.erase_contact_as(
  p_contact_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_psid text;
  v_document_keys text[];
  v_statement_keys text[];
  v_counts jsonb;
  v_keep uuid[];
begin
  if p_action not in ('delete_lead', 'auto_cleanup') then
    raise exception 'unknown action' using errcode = '22023';
  end if;

  select messenger_psid into v_psid from contacts where id = p_contact_id for update;
  if not found then
    return null;
  end if;

  -- Sales records: confirmed now, confirmed once and then cancelled, or
  -- with a receipt number.
  select coalesce(array_agg(s.id), '{}') into v_keep
  from statements s
  where s.contact_id = p_contact_id
    and (s.status = 'confirmed'
         or s.confirmed_at is not null
         or exists (select 1 from statement_receipts r where r.statement_id = s.id));

  select jsonb_build_object(
    'inquiries', (select count(*) from inquiries where contact_id = p_contact_id),
    'messages', (select count(*) from messages where contact_id = p_contact_id),
    'contact_logs', (select count(*) from contact_logs where contact_id = p_contact_id),
    'documents', (select count(*) from contact_documents where contact_id = p_contact_id),
    'quotes', (select count(*) from quotes where contact_id = p_contact_id),
    'statements', (select count(*) from statements
                   where contact_id = p_contact_id and not (id = any (v_keep))),
    'statements_kept', coalesce(array_length(v_keep, 1), 0)
  ) into v_counts;

  select coalesce(array_agg(storage_key), '{}') into v_document_keys
  from contact_documents where contact_id = p_contact_id;

  select coalesce(array_agg(file_storage_key) filter (where file_storage_key is not null), '{}')
  into v_statement_keys
  from statements where contact_id = p_contact_id;

  insert into erased_meta_leads (leadgen_id_hash)
  select public.meta_lead_hash(external_id)
  from inquiries
  where contact_id = p_contact_id and source = 'meta_lead_ad' and external_id is not null
  on conflict (leadgen_id_hash) do nothing;

  delete from messenger_threads
  where contact_id = p_contact_id or (v_psid is not null and psid = v_psid);

  -- Statements first: a statement can point at one of these quotes.
  -- statement_emails go with them (ON DELETE CASCADE).
  -- Confirmed SOAs are sales records, kept for accounting and tax: the
  -- amounts, dates, payments and costs stay; everything that identifies
  -- the customer goes (name, details, remarks, the attached original and
  -- the email log, which holds their address). Their file key is already
  -- in v_statement_keys, so the file is deleted too.
  delete from statement_emails se
  using statements s
  where se.statement_id = s.id and s.id = any (v_keep);
  update statements
  set bill_to_name = 'Erased customer',
      bill_to_details = null,
      remarks = null,
      original_no = null,
      payments = (
        select coalesce(jsonb_agg(p - 'reference' order by ord), '[]'::jsonb)
        from jsonb_array_elements(payments) with ordinality as e(p, ord)
      ),
      file_storage_key = null,
      file_name = null,
      file_content_type = null,
      file_size_bytes = null,
      contact_id = null,
      updated_at = now()
  where id = any (v_keep);
  delete from statements where contact_id = p_contact_id;
  delete from quotes where contact_id = p_contact_id;

  -- Cascades to inquiries, messages, message_clicks, contact_logs,
  -- contact_documents and meta_outbox; vouchers are unlinked.
  delete from contacts where id = p_contact_id;

  insert into activity_log (actor_id, actor_name, action, contact_ids, details)
  values (p_actor_id, p_actor_name, p_action, array[p_contact_id], v_counts);

  return jsonb_build_object(
    'counts', v_counts,
    'storage_keys', to_jsonb(v_document_keys || v_statement_keys)
  );
end;
$$;

revoke execute on function public.erase_contact_as(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.erase_contact_as(uuid, uuid, text, text)
  to service_role;
