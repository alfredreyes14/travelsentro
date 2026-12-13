-- A payment schedule can now cover just the balance left after ARs paid
-- before it was made, not only the whole total. The part of the total no
-- installment covers (total less the installments) counts as paid before
-- the schedule, so ARs cover it first, then the installments, earliest
-- due date first. A schedule that covers the whole total (every one saved
-- so far) leaves nothing unscheduled, so stored next_due_date values don't
-- change. Same rules as applyPaymentsToInstallments() and
-- computeNextDueDate() in lib/soa/totals.ts.
create or replace function public.statement_next_due_date(
  p_installments jsonb,
  p_due_date date,
  p_total numeric,
  p_paid numeric
) returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  v_scheduled numeric;
  v_left numeric;
  v_amount numeric;
  r record;
begin
  if coalesce(p_total, 0) - coalesce(p_paid, 0) <= 0 then
    return null;
  end if;

  select coalesce(sum(round(coalesce((e ->> 'amount')::numeric, 0), 2)), 0)
  into v_scheduled
  from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb)) as x(e);

  v_left := greatest(
    coalesce(p_paid, 0) - greatest(coalesce(p_total, 0) - v_scheduled, 0),
    0
  );

  for r in
    select (e ->> 'dueDate')::date as due, (e ->> 'amount')::numeric as amount
    from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb)) with ordinality as x(e, ord)
    order by (e ->> 'dueDate')::date, ord
  loop
    v_amount := greatest(round(coalesce(r.amount, 0), 2), 0);
    if v_left >= v_amount then
      v_left := v_left - v_amount;
    else
      return r.due;
    end if;
  end loop;

  return p_due_date;
end;
$$;
