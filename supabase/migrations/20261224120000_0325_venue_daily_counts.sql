begin;

-- Daily action totals for each pub. A row says how often, never who.
create table public.venue_daily_counts (
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  count_day date not null,
  signal text not null check (signal in ('opened', 'directions', 'menu', 'booking', 'shared')),
  total integer not null default 1 check (total > 0),
  primary key (venue_id, count_day, signal)
);
create index venue_daily_counts_day_idx on public.venue_daily_counts (count_day);
alter table public.venue_daily_counts enable row level security;
create policy venue_daily_counts_client_deny on public.venue_daily_counts
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.venue_daily_counts from public, anon, authenticated, service_role;
grant select on public.venue_daily_counts to service_role;

-- The only writer. Two taps at once both count, and the day is the London day.
create function public.record_venue_daily_count(p_venue_id text, p_signal text)
returns void language sql security definer set search_path = '' as $$
  insert into public.venue_daily_counts as counts (venue_id, count_day, signal)
  values (p_venue_id, (now() at time zone 'Europe/London')::date, p_signal)
  on conflict (venue_id, count_day, signal) do update set total = counts.total + 1;
$$;
revoke all on function public.record_venue_daily_count(text, text) from public, anon, authenticated;
grant execute on function public.record_venue_daily_count(text, text) to service_role;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on public.venue_daily_counts from posthog_reader';
    execute 'revoke all on function public.record_venue_daily_count(text, text) from posthog_reader';
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    if current_setting('cron.database_name', true) is null then
      raise exception 'venue count retention requires pg_cron to be loaded';
    end if;
    execute 'create extension if not exists pg_cron with schema pg_catalog';
  elsif to_regprocedure('cron.schedule(text,text,text)') is null then
    raise exception 'venue count retention requires pg_cron';
  end if;
  -- 25 months keeps a full year to compare with the year before it.
  perform cron.schedule('pubmax-prune-venue-daily-counts', '23 3 * * *',
    $job$delete from public.venue_daily_counts where count_day < ((now() at time zone 'Europe/London')::date - interval '25 months')::date$job$);
end $$;
commit;
