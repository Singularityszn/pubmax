-- 0323: a read-only, pseudonymous slice of the database for the PostHog warehouse.
-- Captain applies. Agents ship SQL only.
--
-- PostHog is cookieless with a daily identity reset (ADR 0009), so it cannot
-- count returning accounts. This schema gives a PostHog Postgres source six
-- views and nothing else.
--
-- PostHog already syncs public.community_prices, public.drinks and
-- public.pub_heritage. This file ends every read outside analytics_export, so
-- three views of the same names carry their non-personal columns instead.
-- community_prices drops actor, contributor_handle, moderator_note,
-- report_reason, round_spend_id, round_line_index, its row id and hidden_at,
-- and keeps only rows that are not hidden, the rows RLS showed the role before.
-- drinks and pub_heritage hold harvested facts only and keep every column.
--
-- Views run with owner rights (security_invoker off). posthog_reader gets no
-- grant on any base table, so an invoker view would show it nothing. Each view
-- therefore exposes only a pseudonym, days, coarse labels and counts. They are
-- security barriers, so a reader's predicate cannot run before the view's filter.
--
-- account_activity_days starts from every signed-up account. An account with no
-- recorded day has one row with a null active_day, so a signup cohort keeps its
-- whole size after a lost signal or the 13-month prune.
--
-- account_key is sha256 over a fixed label and the account id. Without a stored
-- secret there is no keyed hash. A UUID cannot be guessed from its hash, but
-- anyone who already holds a raw account id can recompute its key.
--
-- City comes from the venue id, as lib/cityVenueIds.ts reads it. An unknown
-- three-letter prefix shows as itself. A national base pub shows as uk.
--
-- posthog_reader already exists in production with a default ACL on public, a
-- grant on plans, and a password the captain set. This file keeps the password.
-- It removes every other grant, membership and default ACL, then refuses to
-- commit if the role can still select any table outside analytics_export.
-- A grant made by another grantor survives a REVOKE, so that check is the gate.
--
-- Reverse: supabase/migrations/rollback/20261216130000_0323_analytics_export_views_rollback.sql

begin;

-- Supabase runs migrations as postgres, which is not a superuser. Postgres
-- refuses an ALTER ROLE that names an attribute the caller lacks, even to
-- switch it off. A new role starts without these attributes, so the block
-- names only LOGIN, INHERIT and the limit, and refuses a role that holds more.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    create role posthog_reader login noinherit connection limit 3;
  else
    alter role posthog_reader login noinherit connection limit 3;
  end if;
  if exists (
    select 1 from pg_roles
    where rolname = 'posthog_reader' and (rolsuper or rolreplication or rolbypassrls or rolcreatedb or rolcreaterole)
  ) then
    raise exception 'posthog_reader holds an attribute it must not hold';
  end if;
end;
$$;
alter role posthog_reader set statement_timeout = '30s';
alter role posthog_reader set idle_in_transaction_session_timeout = '60s';
alter role posthog_reader set default_transaction_read_only = on;

do $$
declare
  r record;
begin
  for r in
    select m.roleid::regrole as granted from pg_auth_members m
    where m.member = 'posthog_reader'::regrole
  loop
    execute format('revoke %s from posthog_reader', r.granted);
  end loop;

  for r in
    select d.defaclrole::regrole as owner, d.defaclnamespace, d.defaclobjtype
    from pg_default_acl d, aclexplode(d.defaclacl) a
    where a.grantee = 'posthog_reader'::regrole
    group by 1, 2, 3
  loop
    execute format('alter default privileges for role %s %s revoke all on %s from posthog_reader',
      r.owner,
      case when r.defaclnamespace = 0 then '' else format('in schema %I', r.defaclnamespace::regnamespace) end,
      case r.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
        when 'T' then 'types' when 'n' then 'schemas' end);
  end loop;

  for r in
    select n.nspname from pg_namespace n
    where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%'
  loop
    -- A non-owner with no privilege on a platform schema cannot revoke there.
    -- The check at the end still refuses any table the role can read.
    begin
      execute format('revoke all on all tables in schema %I from posthog_reader', r.nspname);
      execute format('revoke all on all sequences in schema %I from posthog_reader', r.nspname);
      execute format('revoke all on all routines in schema %I from posthog_reader', r.nspname);
      execute format('revoke all on schema %I from posthog_reader', r.nspname);
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$$;

create schema analytics_export;
revoke all on schema analytics_export from public, anon, authenticated, service_role;

create view analytics_export.account_activity_days
with (security_barrier = true, security_invoker = false) as
select
  encode(sha256(convert_to('pubmax-analytics-export-v1:' || u.id::text, 'UTF8')), 'hex') as account_key,
  (u.created_at at time zone 'UTC')::date as signup_day,
  d.active_day
from auth.users u
left join public.account_active_days d on d.account_id = u.id
where not u.is_anonymous;

create view analytics_export.plans_daily
with (security_barrier = true, security_invoker = false) as
with plan_rows as (
  select
    (p.created_at at time zone 'UTC')::date as created_day,
    coalesce(
      (select s.venue_id from public.plan_stops s where s.plan_id = p.id order by s.position limit 1),
      p.anchor_venue_id
    ) as venue_id,
    (select count(*) from public.plan_stops s where s.plan_id = p.id)::integer as stop_count
  from public.plans p
)
select
  created_day,
  case
    when venue_id is null then null
    when venue_id like 'venue-uk-%' then 'uk'
    when venue_id ~ '^venue-[a-z]{3}-[a-z0-9]{1,12}$' then
      case substring(venue_id from 7 for 3)
        when 'mcr' then 'manchester' when 'bhm' then 'birmingham' when 'lds' then 'leeds'
        when 'liv' then 'liverpool' when 'oxf' then 'oxford' when 'dur' then 'durham'
        when 'glw' then 'glasgow' when 'bri' then 'bristol' when 'cam' then 'cambridge'
        when 'bat' then 'bath' when 'lla' then 'llandudno'
        else substring(venue_id from 7 for 3)
      end
    else 'london'
  end as city,
  stop_count,
  count(*)::integer as plans
from plan_rows
group by 1, 2, 3;

create view analytics_export.pint_drops_daily
with (security_barrier = true, security_invoker = false) as
select
  (d.created_at at time zone 'UTC')::date as drop_day,
  case
    when d.venue_id like 'venue-uk-%' then 'uk'
    when d.venue_id ~ '^venue-[a-z]{3}-[a-z0-9]{1,12}$' then
      case substring(d.venue_id from 7 for 3)
        when 'mcr' then 'manchester' when 'bhm' then 'birmingham' when 'lds' then 'leeds'
        when 'liv' then 'liverpool' when 'oxf' then 'oxford' when 'dur' then 'durham'
        when 'glw' then 'glasgow' when 'bri' then 'bristol' when 'cam' then 'cambridge'
        when 'bat' then 'bath' when 'lla' then 'llandudno'
        else substring(d.venue_id from 7 for 3)
      end
    else 'london'
  end as city,
  case
    when d.measure is distinct from 'pint' then 'not a pint'
    when d.price_gbp < 4 then 'under 4.00'
    when d.price_gbp >= 9 then '9.00 and over'
    else floor(d.price_gbp)::integer || '.00 to ' || floor(d.price_gbp)::integer || '.99'
  end as price_band,
  count(*)::integer as pint_drops
from public.pint_drops d
where d.status = 'visible' and d.visibility <> 'legacy'
group by 1, 2, 3;

create view analytics_export.community_prices
with (security_barrier = true, security_invoker = false) as
select
  p.venue_id,
  p.drink_category,
  p.price_pennies,
  p.signal_key,
  p.signal_value,
  p.submitted_at,
  p.moderated_at,
  p.reported_at,
  p.report_count,
  p.corroborated_at,
  p.contradicted_at
from public.community_prices p
where p.hidden_at is null;

create view analytics_export.drinks
with (security_barrier = true, security_invoker = false) as
select
  d.id, d.venue_id, d.category, d.name, d.producer, d.abv, d.style, d.region,
  d.serving_size, d.price_gbp, d.source, d.licence, d.observed_at, d.created_at
from public.drinks d;

create view analytics_export.pub_heritage
with (security_barrier = true, security_invoker = false) as
select h.id, h.venue_key, h.source, h.fact, h.source_ref, h.retrieved_at
from public.pub_heritage h;

revoke all on all tables in schema analytics_export from public, anon, authenticated, service_role;
grant usage on schema analytics_export to posthog_reader;
grant select on
  analytics_export.account_activity_days,
  analytics_export.plans_daily,
  analytics_export.pint_drops_daily,
  analytics_export.community_prices,
  analytics_export.drinks,
  analytics_export.pub_heritage
to posthog_reader;

do $$
declare
  leaked text;
begin
  select string_agg(format('%I.%I', n.nspname, c.relname), ', ' order by n.nspname, c.relname) into leaked
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and n.nspname not in ('pg_catalog', 'information_schema', 'analytics_export')
    and n.nspname not like 'pg\_%'
    and not exists (select 1 from pg_depend e where e.classid = 'pg_class'::regclass and e.objid = c.oid and e.deptype = 'e')
    and has_schema_privilege('posthog_reader', n.oid, 'usage')
    and has_any_column_privilege('posthog_reader', c.oid, 'select');
  if leaked is not null then
    raise exception 'posthog_reader can still read %', leaked;
  end if;
  if exists (select 1 from pg_auth_members where member = 'posthog_reader'::regrole) then
    raise exception 'posthog_reader is still a member of another role';
  end if;
  if exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) a where a.grantee = 'posthog_reader'::regrole) then
    raise exception 'posthog_reader still has a default privilege';
  end if;
end;
$$;

commit;
