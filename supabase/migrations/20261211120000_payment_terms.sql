-- Settings > Variables > Payment Terms, and payment terms on SOAs.
--
-- (1) payment_terms -- reusable terms staff pick on an SOA (admins edit;
--     SOA users read). Each has:
--       * terms_text: the wording printed on the SOA.
--       * rules: an optional payment plan used to fill in the SOA's payment
--         schedule. An array of
--           { label?, amountType, amount?, dueType, days }
--         amountType: percent (of the SOA total) | fixed (pesos) |
--                     per_pax (pesos x the SOA's pax) | balance (whatever is
--                     left; always the last rule, and only the last).
--         dueType:    soa_date | days_after_soa | days_before_departure.
--         The shape is enforced by paymentTermFormSchema
--         (lib/payment-terms/schema.ts); here only that it is an array.
--       * is_default: picked on new SOAs. At most one term.
-- (2) statements gains
--       * payment_terms_id: the term picked (soft link; cleared if deleted).
--       * payment_terms: the wording as saved on this SOA. Copied in, so a
--         later change in settings never touches a saved SOA.

-- ============================================================================
-- (1) payment_terms
-- ============================================================================

create table public.payment_terms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  terms_text text not null check (length(trim(terms_text)) > 0),
  rules jsonb not null default '[]'::jsonb check (jsonb_typeof(rules) = 'array'),
  is_active boolean not null default true,
  is_default boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  -- A term that's off can't be the default.
  constraint payment_terms_default_is_active check (not is_default or is_active)
);

-- Only one default.
create unique index payment_terms_one_default on public.payment_terms (is_default)
  where is_default;

alter table public.payment_terms enable row level security;

create policy "soa users and admins read payment terms" on public.payment_terms
  for select to authenticated
  using (
    public.is_admin((select auth.uid()))
    or public.has_module_permission((select auth.uid()), 'soa', 'read')
  );

create policy "admins add payment terms" on public.payment_terms
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

create policy "admins edit payment terms" on public.payment_terms
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

create policy "admins delete payment terms" on public.payment_terms
  for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- ============================================================================
-- (2) statements
-- ============================================================================

alter table public.statements
  add column payment_terms_id uuid references public.payment_terms(id) on delete set null,
  add column payment_terms text;
