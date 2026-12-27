-- Business costs: what the business itself pays (rent, permit renewals,
-- salaries...), as opposed to the supplier costs of one SOA
-- (statement_costs). The dashboard takes them off profit on their date.
-- Admins only, like the dashboard.

create table public.business_costs (
  id uuid primary key default gen_random_uuid(),
  description text not null check (length(trim(description)) between 1 and 120),
  -- The day it counts against profit.
  cost_date date not null,
  amount numeric(12, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid()
);

create index business_costs_cost_date_idx on public.business_costs (cost_date);

alter table public.business_costs enable row level security;

create policy "admins read business costs" on public.business_costs
  for select to authenticated
  using (public.is_admin((select auth.uid())));

create policy "admins add business costs" on public.business_costs
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit business costs" on public.business_costs
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

create policy "admins delete business costs" on public.business_costs
  for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- Totals per day, week (from Monday) or month, with the same bucket_start as
-- sales_trend_by_range(). Buckets without costs are left out.
create function public.business_costs_by_range(p_from date, p_to date, p_bucket text)
returns table (bucket_start date, total numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100 then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  if p_bucket is null or p_bucket not in ('day', 'week', 'month') then
    raise exception 'invalid bucket' using errcode = '22023';
  end if;

  return query
  select greatest(date_trunc(p_bucket, c.cost_date::timestamp)::date, p_from), sum(c.amount)
  from business_costs c
  where c.cost_date between p_from and p_to
  group by 1
  order by 1;
end;
$$;

revoke execute on function public.business_costs_by_range(date, date, text) from public, anon;
grant execute on function public.business_costs_by_range(date, date, text) to authenticated, service_role;
