-- Payment terms are now typed per SOA as free text (statements.payment_terms,
-- kept). The Settings > Variables > Payment Terms page is gone, so drop its
-- table and the SOA's link to it.

alter table public.statements drop column if exists payment_terms_id;

drop table if exists public.payment_terms;
