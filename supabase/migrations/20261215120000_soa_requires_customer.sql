-- Every SOA is for a customer in the CRM.
--
-- (1) Staff can't create an SOA without a CRM contact, or take the contact
--     off an SOA that has one (hint statement_needs_contact). Switching to
--     another contact is fine. SOAs saved without a contact before this
--     change keep working; the SOA form asks for one the next time they
--     are saved, and they can be linked from the contact's page.
--     The database's own jobs aren't held to it: erasing a customer still
--     clears the contact on the sales it keeps.
-- (2) statements_same_customer(): two SOAs are for the same customer only
--     when both are linked to the same contact. No more matching by
--     Bill-to name. So an AR on an SOA without a contact can't move.

-- ============================================================================
-- (1) A contact is required
-- ============================================================================

-- SECURITY INVOKER on purpose, so current_user tells staff apart from the
-- database's own jobs (as in statements_soft_delete).
create function public.statements_require_contact()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.contact_id is null
     and (tg_op = 'INSERT' or old.contact_id is not null) then
    raise exception 'an SOA must be linked to a customer'
      using errcode = '23502', hint = 'statement_needs_contact';
  end if;
  return new;
end;
$$;

revoke execute on function public.statements_require_contact() from public, anon;

create trigger statements_require_contact
  before insert or update of contact_id on public.statements
  for each row execute function public.statements_require_contact();

-- ============================================================================
-- (2) Same customer = same contact
-- ============================================================================

create or replace function public.statements_same_customer(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select a.contact_id is not null and a.contact_id = b.contact_id
    from statements a, statements b
    where a.id = p_a and b.id = p_b
  ), false)
$$;
