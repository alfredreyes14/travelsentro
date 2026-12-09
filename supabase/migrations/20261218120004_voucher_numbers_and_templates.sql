-- Voucher numbers, voucher designs (templates) and voucher emails.
--
-- (1) voucher_no -- every voucher gets one: <2-digit year>-100001, same
--     rule as AR and SOA numbers (20261218120001_soa_ar_numbers_never_reset):
--     one running count (doc_sequences kind 'voucher') that never restarts
--     and keeps counting past 199999 (200000, ...). The year prefix is the
--     year the voucher is created in (Manila time), so the last voucher of
--     2026 might be 26-100245 and the first of 2027 27-100246. The number
--     never changes.
--     `code` stays as an optional second code (e.g. a partner's own code).
-- (2) voucher_templates -- an uploaded PNG/JPG voucher design plus where
--     each field (for now only the voucher no.) prints on it. The image is
--     in the private R2 bucket (storage_key): a blank design could be used
--     to fake vouchers, so it is never on the public CDN. Field positions
--     are fractions of the image (0-1), so they don't depend on the image's
--     pixel size. The image can't be swapped after upload -- a new design
--     is a new template -- so a voucher reprints on the design it was made
--     with. No delete: templates are archived (is_archived).
-- (3) vouchers.template_id -- the design a voucher prints on.
--     vouchers.batch_id -- vouchers generated together, so the whole print
--     run downloads as one PDF.
-- (4) voucher_emails -- one row per voucher emailed, sent or failed.
--
-- Access follows the vouchers module's permissions (read/create/update).

-- ============================================================================
-- (1) voucher_no
-- ============================================================================

alter table public.doc_sequences drop constraint doc_sequences_kind_check;
alter table public.doc_sequences
  add constraint doc_sequences_kind_check check (kind in ('receipt', 'statement', 'voucher'));

alter table public.vouchers add column voucher_no text unique;

create function public.set_voucher_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.voucher_no := old.voucher_no;
    return new;
  end if;

  new.voucher_no := next_doc_no(
    'voucher',
    extract(year from (coalesce(new.created_at, now()) at time zone 'Asia/Manila'))::int
  );
  return new;
end;
$$;

revoke execute on function public.set_voucher_no() from public, anon, authenticated;

-- Existing vouchers, oldest first, so numbers follow creation order.
do $$
declare
  r record;
begin
  for r in
    select id, extract(year from (created_at at time zone 'Asia/Manila'))::int as y
    from public.vouchers
    order by created_at, id
  loop
    update public.vouchers set voucher_no = public.next_doc_no('voucher', r.y) where id = r.id;
  end loop;
end;
$$;

alter table public.vouchers alter column voucher_no set not null;

create trigger vouchers_set_voucher_no
  before insert or update on public.vouchers
  for each row execute function public.set_voucher_no();

-- ============================================================================
-- (2) voucher_templates
-- ============================================================================

create table public.voucher_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  storage_key text not null unique,
  content_type text not null check (content_type in ('image/png', 'image/jpeg')),
  image_width integer not null check (image_width > 0),
  image_height integer not null check (image_height > 0),
  -- Printed width; the height follows the image's shape.
  width_mm numeric(6, 1) not null check (width_mm between 20 and 600),
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
  is_archived boolean not null default false,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.voucher_templates enable row level security;

create policy "vouchers read voucher_templates" on public.voucher_templates
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'vouchers', 'read'));

create policy "vouchers create voucher_templates" on public.voucher_templates
  for insert to authenticated
  with check (public.has_module_permission((select auth.uid()), 'vouchers', 'create'));

create policy "vouchers update voucher_templates" on public.voucher_templates
  for update to authenticated
  using (public.has_module_permission((select auth.uid()), 'vouchers', 'update'))
  with check (public.has_module_permission((select auth.uid()), 'vouchers', 'update'));

-- The image never changes after upload (see header).
create function public.keep_voucher_template_image()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.storage_key := old.storage_key;
  new.content_type := old.content_type;
  new.image_width := old.image_width;
  new.image_height := old.image_height;
  new.updated_at := now();
  return new;
end;
$$;

create trigger voucher_templates_keep_image
  before update on public.voucher_templates
  for each row execute function public.keep_voucher_template_image();

-- ============================================================================
-- (3) vouchers.template_id, vouchers.batch_id
-- ============================================================================

alter table public.vouchers
  add column template_id uuid references public.voucher_templates(id),
  add column batch_id uuid;

create index vouchers_template_id_idx on public.vouchers(template_id);
create index vouchers_batch_id_idx on public.vouchers(batch_id);

-- ============================================================================
-- (4) voucher_emails
-- ============================================================================

create table public.voucher_emails (
  id uuid primary key default gen_random_uuid(),
  voucher_id uuid not null references public.vouchers(id) on delete cascade,
  sent_to text not null,
  subject text not null,
  status text not null check (status in ('sent', 'failed')),
  provider_message_id text,
  sent_by_name text,
  created_at timestamptz not null default now()
);

alter table public.voucher_emails enable row level security;

create index voucher_emails_voucher_id_idx on public.voucher_emails(voucher_id);

create policy "vouchers read voucher_emails" on public.voucher_emails
  for select to authenticated
  using (public.has_module_permission((select auth.uid()), 'vouchers', 'read'));

create policy "vouchers update insert voucher_emails" on public.voucher_emails
  for insert to authenticated
  with check (public.has_module_permission((select auth.uid()), 'vouchers', 'update'));

-- Erasing a customer (erase_contact_as, or any other contact delete)
-- removes the log of vouchers emailed to them, like statement_emails: by
-- the vouchers assigned to them, and by their email address. Runs before
-- the delete, while the vouchers still point at the contact.
create function public.delete_contact_voucher_emails()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from voucher_emails ve
  using vouchers v
  where ve.voucher_id = v.id and v.contact_id = old.id;

  if old.email is not null and trim(old.email) <> '' then
    delete from voucher_emails where lower(sent_to) = lower(trim(old.email));
  end if;

  return old;
end;
$$;

revoke execute on function public.delete_contact_voucher_emails() from public, anon, authenticated;

create trigger contacts_delete_voucher_emails
  before delete on public.contacts
  for each row execute function public.delete_contact_voucher_emails();
