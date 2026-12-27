-- Two-sided voucher designs, and archiving / deleting vouchers.
--
-- (1) voucher_templates.back_* -- the design's back image, next to the front
--     (storage_key etc.). Every new design needs both sides (the insert
--     policy checks it). Designs from before this have no back: it can be
--     added once, and from then on it can't change, like the front. Until
--     then they keep printing the front only.
--     Which side a field prints on, and whether it runs horizontally or
--     vertically, is in the fields jsonb (lib/vouchers/template-fields.ts).
-- (2) vouchers.archived_at -- set when a voucher is archived (vouchers
--     Edit): hidden from the list, the SOA voucher picker and print-run
--     PDFs, and can be restored.
-- (3) Vouchers can be permanently deleted, with the new vouchers Delete
--     permission (admins have it already; staff need it granted). The
--     number is not reused, and the voucher's email log goes with it.
--     SOAs keep their own copy of a voucher's name and code.
-- (4) voucher_issue_details() -- whether a voucher is already with a
--     customer, for the warning before deleting it.

-- ============================================================================
-- (1) voucher_templates: the back
-- ============================================================================

alter table public.voucher_templates
  add column back_storage_key text unique,
  add column back_content_type text check (back_content_type in ('image/png', 'image/jpeg')),
  add column back_image_width integer check (back_image_width > 0),
  add column back_image_height integer check (back_image_height > 0),
  add constraint voucher_templates_back_complete check (
    num_nonnulls(back_storage_key, back_content_type, back_image_width, back_image_height) in (0, 4)
  ),
  add constraint voucher_templates_back_not_front check (back_storage_key <> storage_key);

drop policy "vouchers create voucher_templates" on public.voucher_templates;
create policy "vouchers create voucher_templates" on public.voucher_templates
  for insert to authenticated
  with check (
    public.has_module_permission((select auth.uid()), 'vouchers', 'create')
    and back_storage_key is not null
  );

create or replace function public.keep_voucher_template_image()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.storage_key := old.storage_key;
  new.content_type := old.content_type;
  new.image_width := old.image_width;
  new.image_height := old.image_height;
  -- A missing back can be added once.
  if old.back_storage_key is not null then
    new.back_storage_key := old.back_storage_key;
    new.back_content_type := old.back_content_type;
    new.back_image_width := old.back_image_width;
    new.back_image_height := old.back_image_height;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- ============================================================================
-- (2) vouchers.archived_at
-- ============================================================================

alter table public.vouchers add column archived_at timestamptz;

-- ============================================================================
-- (3) deleting vouchers
-- ============================================================================

create policy "vouchers delete vouchers" on public.vouchers
  for delete to authenticated
  using (public.has_module_permission((select auth.uid()), 'vouchers', 'delete'));

-- ============================================================================
-- (4) voucher_issue_details
-- ============================================================================

-- Security definer: staff who can delete vouchers may not be able to read
-- SOAs, so this says only whether one uses the voucher. No row if the
-- voucher doesn't exist or the caller can't delete vouchers.
create function public.voucher_issue_details(p_voucher_id uuid)
returns table (is_assigned boolean, is_redeemed boolean, is_emailed boolean, is_on_soa boolean)
language sql
stable
security definer
set search_path = public
as $$
  select
    v.status = 'assigned' or v.contact_id is not null,
    v.status = 'redeemed' or v.redeemed_at is not null,
    exists (select 1 from voucher_emails e where e.voucher_id = v.id and e.status = 'sent'),
    exists (
      select 1 from statements s
      where s.deleted_at is null
        and s.discounts @> jsonb_build_array(jsonb_build_object('voucherId', v.id::text))
    )
  from vouchers v
  where v.id = p_voucher_id
    and has_module_permission((select auth.uid()), 'vouchers', 'delete');
$$;

revoke execute on function public.voucher_issue_details(uuid) from public, anon;
grant execute on function public.voucher_issue_details(uuid) to authenticated;
