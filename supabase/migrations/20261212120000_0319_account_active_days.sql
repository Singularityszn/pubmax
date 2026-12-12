begin;

create table public.account_active_days (
  account_id uuid not null references auth.users(id) on delete cascade,
  active_day date not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  visit_count smallint not null default 1 check (visit_count between 1 and 48),
  device_type text not null check (device_type in ('phone', 'tablet', 'desktop', 'unknown')),
  shell text not null check (shell in ('web', 'ios', 'android')),
  browser_family text not null check (browser_family in ('safari', 'chrome', 'firefox', 'edge', 'other')),
  primary key (account_id, active_day)
);
create index account_active_days_day_idx on public.account_active_days (active_day, account_id);
alter table public.account_active_days enable row level security;
create policy account_active_days_client_deny on public.account_active_days
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.account_active_days from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.account_active_days to service_role;

-- The first counted day, kept apart from the rows so deletion and retention cannot move it.
create table pubmax_private.account_activity_start (
  singleton boolean primary key default true check (singleton),
  started_on date not null
);
alter table pubmax_private.account_activity_start enable row level security;
revoke all on pubmax_private.account_activity_start from public, anon, authenticated, service_role;

-- Keep the deletion lock first, then remove these rows before 0306 archives the account.
create function pubmax_private.delete_account_activity_before_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.account_active_days where account_id = old.id;
  return old;
end;
$$;
revoke all on function pubmax_private.delete_account_activity_before_archive() from public, anon, authenticated, service_role;
create trigger n_account_activity_before_archive before delete on auth.users
  for each row execute function pubmax_private.delete_account_activity_before_archive();
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on public.account_active_days from posthog_reader';
  end if;
end $$;

create function public.record_account_active_day(p_account_id uuid, p_device_type text, p_shell text, p_browser_family text)
returns void language sql security definer set search_path = '' as $$
  insert into public.account_active_days (account_id, active_day, device_type, shell, browser_family)
  select p_account_id, (now() at time zone 'UTC')::date, p_device_type, p_shell, p_browser_family
  from auth.users where id = p_account_id and not is_anonymous
  on conflict (account_id, active_day) do update set
    last_seen_at = greatest(public.account_active_days.last_seen_at, now()),
    visit_count = least(48, public.account_active_days.visit_count +
      case when public.account_active_days.last_seen_at <= now() - interval '30 minutes' then 1 else 0 end),
    device_type = excluded.device_type, shell = excluded.shell, browser_family = excluded.browser_family;
  insert into pubmax_private.account_activity_start (started_on)
  select (now() at time zone 'UTC')::date where exists (select 1 from public.account_active_days)
  on conflict (singleton) do nothing;
$$;
revoke all on function public.record_account_active_day(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.record_account_active_day(uuid, text, text, text) to service_role;

create function public.account_activity_metrics()
returns jsonb language sql stable security definer set search_path = '' as $$
  with bounds as (
    select (now() at time zone 'UTC')::date as today,
      (select started_on from pubmax_private.account_activity_start) as started
  ), recent as (
    select d.* from public.account_active_days d, bounds b where d.active_day >= b.today - 29
  ), latest as (
    select distinct on (account_id) account_id, device_type, shell, browser_family
    from recent order by account_id, active_day desc, last_seen_at desc
  )
  select jsonb_build_object(
    'started', b.started,
    'today', b.today,
    'daily', case when b.started is not null then (select count(distinct account_id) from recent where active_day = b.today) end,
    'weekly', case when b.started <= b.today - 6 then (select count(distinct account_id) from recent where active_day >= b.today - 6) end,
    'monthly', case when b.started <= b.today - 29 then (select count(distinct account_id) from recent) end,
    'returning', case when b.started <= b.today - 6 then (select count(*) from (select account_id from recent where active_day >= b.today - 6 group by account_id having count(*) >= 2) x) end,
    'signed_in_accounts', (select count(*) from auth.users where not is_anonymous and last_sign_in_at >= b.today::timestamp at time zone 'UTC' and last_sign_in_at < (b.today + 1)::timestamp at time zone 'UTC'),
    'new_accounts', (select count(*) from auth.users where not is_anonymous and created_at >= b.today::timestamp at time zone 'UTC' and created_at < (b.today + 1)::timestamp at time zone 'UTC'),
    'device_types', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select device_type k, count(*) n from latest group by device_type) d),
    'shells', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select shell k, count(*) n from latest group by shell) d),
    'browsers', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select browser_family k, count(*) n from latest group by browser_family) d)
  ) from bounds b;
$$;
revoke all on function public.account_activity_metrics() from public, anon, authenticated;
grant execute on function public.account_activity_metrics() to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on function public.record_account_active_day(uuid, text, text, text) from posthog_reader';
    execute 'revoke all on function public.account_activity_metrics() from posthog_reader';
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    if current_setting('cron.database_name', true) is null then
      raise exception 'account activity retention requires pg_cron to be loaded';
    end if;
    execute 'create extension if not exists pg_cron with schema pg_catalog';
  elsif to_regprocedure('cron.schedule(text,text,text)') is null then
    raise exception 'account activity retention requires pg_cron';
  end if;
  perform cron.schedule('pubmax-prune-account-active-days', '17 3 * * *',
    $job$delete from public.account_active_days where active_day < ((now() at time zone 'UTC')::date - interval '13 months')::date$job$);
end $$;
commit;
