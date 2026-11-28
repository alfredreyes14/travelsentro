-- Per-visitor rate limit for the public inquiry form (stage 3 of the
-- security roadmap). Stops one visitor (one IP address) from flooding the
-- CRM and using up Resend's 100 free emails a day.
--
--   * inquiry_rate_limit_hits -- one row per accepted submission. Holds a
--       keyed hash of the visitor's IP (made in app/api/inquiries, never the
--       IP itself) and the form's request_id. Rows older than a day are
--       deleted on every call, so the table stays tiny.
--   * check_inquiry_rate_limit(hash, request_id, limit, window_seconds) --
--       true when the submission may go ahead (and records it), false when
--       the visitor already has `limit` submissions in the window. A retry
--       of the same request_id (double click, network retry) is not counted
--       twice.
--
-- Service-role only: the route calls it with the service key, after the
-- Turnstile check. RLS is on with no policies, so the public and signed-in
-- keys can't read or write the table.

create table public.inquiry_rate_limit_hits (
  id bigint generated always as identity primary key,
  visitor_hash text not null check (length(visitor_hash) between 16 and 128),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (visitor_hash, request_id)
);

create index inquiry_rate_limit_hits_visitor_recent
  on public.inquiry_rate_limit_hits (visitor_hash, created_at desc);
create index inquiry_rate_limit_hits_created_at
  on public.inquiry_rate_limit_hits (created_at);

alter table public.inquiry_rate_limit_hits enable row level security;
revoke all on table public.inquiry_rate_limit_hits from public, anon, authenticated;

create or replace function public.check_inquiry_rate_limit(
  p_visitor_hash text,
  p_request_id uuid,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_visitor_hash is null or p_request_id is null
     or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'check_inquiry_rate_limit: invalid arguments';
  end if;

  -- One visitor's submissions are checked one at a time, so two requests
  -- sent at the same moment can't both squeeze under the limit.
  perform pg_advisory_xact_lock(
    hashtextextended('inquiry_rate_limit:' || p_visitor_hash, 0)
  );

  delete from public.inquiry_rate_limit_hits
  where created_at < now() - greatest(interval '1 day', make_interval(secs => p_window_seconds));

  -- The same submission retried: already counted, let it through.
  if exists (
    select 1 from public.inquiry_rate_limit_hits
    where visitor_hash = p_visitor_hash and request_id = p_request_id
  ) then
    return true;
  end if;

  select count(*) into v_count
  from public.inquiry_rate_limit_hits
  where visitor_hash = p_visitor_hash
    and created_at > now() - make_interval(secs => p_window_seconds);

  if v_count >= p_limit then
    return false;
  end if;

  insert into public.inquiry_rate_limit_hits (visitor_hash, request_id)
  values (p_visitor_hash, p_request_id);
  return true;
end;
$$;

revoke execute on function public.check_inquiry_rate_limit(text, uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_inquiry_rate_limit(text, uuid, integer, integer)
  to service_role;
