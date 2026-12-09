-- ARs tied to an SOA can't be deleted.
--
-- An AR is a record of money received: once it is on an SOA it stays.
-- Staff get an error (hint receipt_on_soa) if they try to delete one.
-- Every AR has an SOA today (statement_id is required), so in practice no
-- AR can be deleted by staff. ARs deleted before this rule can still be
-- restored. The database's own jobs (SECURITY DEFINER, e.g. customer
-- erase) aren't held to it, as with the other staff-only rules here.
--
-- Unchanged from 20261208120000 except for the receipt_on_soa check.

create or replace function public.receipts_soft_delete()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_staff boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if v_staff then
      new.deleted_at := null;
      new.deleted_by := null;
      new.created_by := auth.uid();
    end if;
  else
    new.created_by := old.created_by;
    if v_staff then
      if old.deleted_at is not null and new.deleted_at is not null then
        raise exception 'receipt is deleted'
          using errcode = '42501', hint = 'receipt_deleted';
      end if;
      if old.deleted_at is null and new.deleted_at is not null
         and new.statement_id is not null then
        raise exception 'receipt is on a statement'
          using errcode = '42501', hint = 'receipt_on_soa';
      end if;
      if new.deleted_at is distinct from old.deleted_at
         and not public.has_module_permission(auth.uid(), 'soa', 'delete') then
        raise exception 'permission denied' using errcode = '42501';
      end if;
    end if;

    if old.deleted_at is null and new.deleted_at is not null then
      new.deleted_at := now();
      new.deleted_by := auth.uid();
    elsif old.deleted_at is not null and new.deleted_at is null then
      new.deleted_by := null;
    else
      new.deleted_at := old.deleted_at;
      new.deleted_by := old.deleted_by;
    end if;
  end if;

  if new.deleted_at is null
     and exists (select 1 from statements s where s.id = new.statement_id and s.deleted_at is not null) then
    raise exception 'statement is deleted'
      using errcode = '23503', hint = 'statement_deleted';
  end if;
  return new;
end;
$$;
