-- An SOA with an acknowledgement receipt (AR) is a confirmed sale.
--
-- Staff no longer confirm SOAs by hand. statements_set_paid (which already
-- runs whenever an AR is added, edited, moved, deleted or restored, through
-- receipts_refresh_statement) now also sets the status:
--   * Issued + at least one live AR  -> Confirmed. confirmed_at/by come
--     from statements_track_status, so they record when and by whom the
--     first AR was added.
--   * Never moves a Confirmed SOA back: SOAs confirmed by hand before this
--     change stay Confirmed, and so does an SOA whose AR is later deleted
--     or moved.
--   * Cancelled stays Cancelled, AR or not. Undoing a cancel (set to
--     Issued) lands on Confirmed if the SOA has an AR or was confirmed
--     before it was cancelled (confirmed_at is kept on cancel).
--
-- Trigger order (before triggers run by name): statements_set_paid runs
-- before statements_track_status, so the status set here gets its times.

create or replace function public.statements_set_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_receipt boolean;
begin
  new.amount_paid := coalesce(
    (select sum(r.amount) from receipts r
      where r.statement_id = new.id and r.deleted_at is null), 0
  );
  new.next_due_date := public.statement_next_due_date(
    new.installments, new.due_date, new.total_amount, new.amount_paid
  );

  v_has_receipt := exists (
    select 1 from receipts r where r.statement_id = new.id and r.deleted_at is null
  );
  if new.status = 'issued'
     and (v_has_receipt
          or (tg_op = 'UPDATE' and old.status = 'cancelled' and old.confirmed_at is not null)) then
    new.status := 'confirmed';
  end if;

  return new;
end;
$$;

-- Issued SOAs that already have an AR become Confirmed.
update public.statements s
set amount_paid = amount_paid
where s.status = 'issued'
  and s.deleted_at is null
  and exists (
    select 1 from public.receipts r where r.statement_id = s.id and r.deleted_at is null
  );
