-- Settings > Variables: SOA fees and the USD -> PHP conversion rate.
--
-- (1) fees -- fees staff can tick on an SOA (admins edit; SOA users read).
--     A fee is one of:
--       * fixed    -- a flat peso amount per SOA (value = pesos)
--       * per_pax  -- a peso amount per traveller (value x the SOA's pax)
--       * percent  -- a percent of the amount after discounts (value = %)
--     Fees are added after taxes and are not taxed (like the service
--     charge): total = items - discount + tax + fees + service charge.
-- (2) statements gains
--       * fees: the fees ticked on this SOA, with the type and value copied
--         in when it was added, so a later change never touches an old SOA.
--       * fee_amount: their sum. Like service_charge, it is ALSO counted in
--         subtotal_amount, so statements_total_matches_parts
--         (total = subtotal - discount + tax) and the sales dashboard stay
--         right without changes. Kept on its own for reporting.
-- (3) currency_rates -- how many pesos one unit of a foreign currency is
--     worth. Poster imports use it to turn a USD price into PHP. Readable by
--     any signed-in user (it's not sensitive); admins edit.

-- ============================================================================
-- (1) fees
-- ============================================================================

create table public.fees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  fee_type text not null check (fee_type in ('fixed', 'per_pax', 'percent')),
  value numeric(12, 3) not null check (value > 0),
  is_active boolean not null default true,
  -- Ticked on new SOAs by default.
  default_on boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  constraint fees_percent_at_most_100 check (fee_type <> 'percent' or value <= 100),
  constraint fees_peso_whole_centavos check (fee_type = 'percent' or value = round(value, 2))
);

alter table public.fees enable row level security;

create policy "soa users and admins read fees" on public.fees
  for select to authenticated
  using (
    public.is_admin((select auth.uid()))
    or public.has_module_permission((select auth.uid()), 'soa', 'read')
  );

create policy "admins add fees" on public.fees
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit fees" on public.fees
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

create policy "admins delete fees" on public.fees
  for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- ============================================================================
-- (2) statements
-- ============================================================================

alter table public.statements
  add column fees jsonb not null default '[]'::jsonb
    check (jsonb_typeof(fees) = 'array'),
  add column fee_amount numeric(12, 2) not null default 0 check (fee_amount >= 0),
  add constraint statements_fees_in_subtotal
    check (fee_amount + service_charge <= subtotal_amount);

-- ============================================================================
-- (3) currency_rates
-- ============================================================================

create table public.currency_rates (
  currency text primary key check (currency in ('USD')),
  -- Pesos per 1 unit of the currency, e.g. 58.25 for USD.
  php_rate numeric(12, 4) not null check (php_rate > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid()
);

alter table public.currency_rates enable row level security;

create policy "signed-in users read currency rates" on public.currency_rates
  for select to authenticated
  using (true);

create policy "admins add currency rates" on public.currency_rates
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit currency rates" on public.currency_rates
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));
