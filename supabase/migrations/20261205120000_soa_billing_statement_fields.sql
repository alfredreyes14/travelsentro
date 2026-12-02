-- SOA maker: fields for a full billing statement, and payment options.
--
-- (1) statements.description -- what the SOA is for, printed in its header
--     (e.g. "Shanghai + Beijing Twin Cities").
-- (2) statements.service_charge -- a fixed amount added after taxes (not
--     taxed, not reduced by discounts). It is ALSO counted in
--     subtotal_amount, so statements_total_matches_parts
--     (total = subtotal - discount + tax) and the sales dashboard
--     (subtotal - discounts = net sales) stay right without changes. Kept
--     on its own here so the SOA can print it as its own line.
--     Line items need no column change: headings, text lines and notes are
--     new shapes inside line_items (lib/soa/soa-row.ts), and only priced
--     items count toward the stored amounts.
-- (3) payment_options -- the bank accounts / e-wallets printed on every SOA
--     that still has a balance. Same access as taxes: admins edit, SOA
--     users and admins read (the PDF is rendered as the signed-in user).
--
-- Additive only.

-- ============================================================================
-- (1) + (2) statements
-- ============================================================================
alter table public.statements
  add column description text,
  add column service_charge numeric(12, 2) not null default 0
    check (service_charge >= 0),
  add constraint statements_service_charge_in_subtotal
    check (service_charge <= subtotal_amount);

-- ============================================================================
-- (3) payment_options
-- ============================================================================
create table public.payment_options (
  id uuid primary key default gen_random_uuid(),
  -- e.g. "BDO", "GCash", "Maya"
  name text not null check (length(trim(name)) > 0),
  account_name text,
  account_number text,
  -- Branch, instructions, etc. Printed as is, one line per line.
  details text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid()
);

alter table public.payment_options enable row level security;

create index payment_options_sort_idx on public.payment_options (sort_order, name);

create policy "soa users and admins read payment options" on public.payment_options
  for select to authenticated
  using (
    public.is_admin((select auth.uid()))
    or public.has_module_permission((select auth.uid()), 'soa', 'read')
  );

create policy "admins add payment options" on public.payment_options
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit payment options" on public.payment_options
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

create policy "admins delete payment options" on public.payment_options
  for delete to authenticated
  using (public.is_admin((select auth.uid())));
