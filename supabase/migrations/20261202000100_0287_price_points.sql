begin;

create table pubmax_private.price_point_writes (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  venue_id text not null,
  observation_id uuid,
  written_at timestamptz not null,
  price_pennies integer not null,
  drop_id uuid unique,
  refresh_bonus boolean not null,
  rejected boolean not null default false,
  unique (observation_id, written_at, price_pennies)
);
create index price_point_writes_owner_pub on pubmax_private.price_point_writes(profile_id, venue_id);

create table pubmax_private.price_points_ledger (
  write_id bigint not null references pubmax_private.price_point_writes(id) on delete cascade,
  reason text not null check (reason in ('logged', 'checked', 'reversed')),
  points integer not null check (points between -25 and 15 and points <> 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (write_id, reason)
);
create index price_points_ledger_awards_by_date
  on pubmax_private.price_points_ledger(created_at) where points > 0;
alter table pubmax_private.price_point_writes enable row level security;
alter table pubmax_private.price_points_ledger enable row level security;
revoke all on pubmax_private.price_point_writes, pubmax_private.price_points_ledger
from public, anon, authenticated, service_role;

create function pubmax_private.reverse_price_points(p_write_id bigint) returns void
language sql security definer set search_path = '' as $$
  insert into pubmax_private.price_points_ledger (write_id, reason, points)
  select p_write_id, 'reversed', -sum(points)::integer
  from pubmax_private.price_points_ledger where write_id = p_write_id and points > 0
  having sum(points) > 0
  on conflict (write_id, reason) do nothing
$$;

create function pubmax_private.previous_price_points(
  p_venue_id text, p_at timestamptz, p_observation_id uuid, p_drop_id uuid
) returns table(price_pennies integer, submitted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select prices.price_pennies, prices.submitted_at from (
    select c.price_pennies, c.submitted_at from public.community_prices c
    where c.venue_id = p_venue_id and c.drink_category = 'beer' and c.hidden_at is null
      and c.id is distinct from p_observation_id and c.submitted_at <= p_at
    union all
    select round(d.price_gbp * 100)::integer, d.created_at from public.pint_drops d
    where d.venue_id = p_venue_id and d.status = 'visible' and d.visibility in ('public', 'anonymous')
      and d.measure = 'pint' and d.price_gbp is not null
      and d.id is distinct from p_drop_id and d.created_at <= p_at
  ) prices order by prices.submitted_at desc limit 1
$$;

-- The observation is written first in the paired RPC. Capture the prior price
-- before the upsert drops it and register the new observation for the drop.
create function pubmax_private.capture_price_points_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
  v_old_write bigint;
  v_previous record;
begin
  if new.drink_category <> 'beer'
    or new.actor !~ '^profile:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then return new; end if;
  select id into v_profile from public.profiles
  where id = substring(new.actor from 9)::uuid and user_id is not null and tombstoned_at is null;
  if v_profile is null then return new; end if;
  if tg_op = 'UPDATE' and old.submitted_at = new.submitted_at and old.price_pennies = new.price_pennies
    and old.hidden_at is not distinct from new.hidden_at
    and old.moderated_at is not distinct from new.moderated_at then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('price-points:' || v_profile::text, 0));
  if tg_op = 'UPDATE' then
    if new.moderated_at is not null and (old.moderated_at is distinct from new.moderated_at
      or old.hidden_at is distinct from new.hidden_at) then
      for v_old_write in update pubmax_private.price_point_writes set rejected = new.hidden_at is not null
        where observation_id = old.id and written_at = old.submitted_at
          and price_pennies = old.price_pennies returning id
      loop
        if new.hidden_at is not null then
          perform pubmax_private.reverse_price_points(v_old_write);
        else
          delete from pubmax_private.price_points_ledger l
          where l.write_id = v_old_write and l.reason = 'reversed'
            and not exists (
              select 1 from pubmax_private.price_point_writes w
              join public.pint_drops d on d.id = w.drop_id
              where w.id = v_old_write and d.status = 'hidden' and d.moderated_at is not null
            );
        end if;
      end loop;
    end if;
    if old.submitted_at = new.submitted_at and old.price_pennies = new.price_pennies then return new; end if;
  end if;
  if new.round_spend_id is not null then return new; end if;

  select price_pennies, submitted_at into v_previous from (
    select * from pubmax_private.previous_price_points(new.venue_id, new.submitted_at, new.id, null)
    union all
    select old.price_pennies, old.submitted_at where tg_op = 'UPDATE' and old.hidden_at is null
  ) prices order by submitted_at desc limit 1;
  insert into pubmax_private.price_point_writes
    (profile_id, venue_id, observation_id, written_at, price_pennies, refresh_bonus, rejected)
  values (v_profile, new.venue_id, new.id, new.submitted_at, new.price_pennies,
    v_previous.submitted_at is null or v_previous.submitted_at < new.submitted_at - interval '30 days'
      or v_previous.price_pennies <> new.price_pennies, new.hidden_at is not null)
  on conflict (observation_id, written_at, price_pennies) do nothing;
  return new;
end $$;
create trigger price_points_capture after insert or update on public.community_prices
for each row execute function pubmax_private.capture_price_points_write();

create function pubmax_private.credit_price_points(
  p_write_id bigint, p_profile_id uuid, p_reason text, p_points integer, p_now timestamptz
) returns void
language sql security definer set search_path = '' as $$
  insert into pubmax_private.price_points_ledger (write_id, reason, points, created_at)
  select p_write_id, p_reason, available.points, p_now
  from (
    select least(p_points, 50 - coalesce(sum(l.points), 0))::integer as points
    from pubmax_private.price_points_ledger l join pubmax_private.price_point_writes w on w.id = l.write_id
    where w.profile_id = p_profile_id and l.points > 0
      and l.created_at >= date_trunc('day', p_now at time zone 'Europe/London') at time zone 'Europe/London'
  ) available
  where available.points > 0
  on conflict (write_id, reason) do nothing
$$;

create function pubmax_private.award_pint_price_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
  v_write pubmax_private.price_point_writes%rowtype;
  v_now timestamptz;
  v_previous record;
begin
  if tg_op = 'INSERT' then
    if new.price_gbp is null or new.visibility = 'legacy' then return new; end if;
    select p.id into v_profile from public.profile_handle_aliases a
    join public.profiles p on p.id = a.profile_id
    where lower(a.handle) = lower(new.handle)
      and p.user_id is not null and p.tombstoned_at is null;
  else
    if old.status = new.status and old.price_evidence is not distinct from new.price_evidence
      and old.confirmation_id is not distinct from new.confirmation_id
      and old.moderated_at is not distinct from new.moderated_at then return new; end if;
    select profile_id into v_profile from pubmax_private.price_point_writes where drop_id = new.id;
  end if;
  if v_profile is null then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('price-points:' || v_profile::text, 0));
  if tg_op = 'UPDATE' then
    select * into v_write from pubmax_private.price_point_writes where drop_id = new.id;
  end if;
  v_now := clock_timestamp();
  if tg_op = 'INSERT' then
    if new.measure = 'pint' then
      update pubmax_private.price_point_writes set drop_id = new.id
      where id = (
        select id from pubmax_private.price_point_writes
        where profile_id = v_profile and venue_id = new.venue_id and written_at = new.created_at
          and price_pennies = round(new.price_gbp * 100) and drop_id is null
        limit 1
      ) returning * into v_write;
    end if;
    if v_write.id is null then
      select * into v_previous from pubmax_private.previous_price_points(new.venue_id, new.created_at, null, new.id);
      insert into pubmax_private.price_point_writes
        (profile_id, venue_id, written_at, price_pennies, refresh_bonus, drop_id, rejected)
      values (v_profile, new.venue_id, new.created_at, round(new.price_gbp * 100),
        v_previous.submitted_at is null or v_previous.submitted_at < new.created_at - interval '30 days'
          or v_previous.price_pennies <> round(new.price_gbp * 100), new.id,
        new.measure <> 'pint' or new.status <> 'visible')
      returning * into v_write;
    end if;
    if new.measure <> 'pint' or new.status <> 'visible' or v_write.rejected then return new; end if;
    if exists (
      select 1 from pubmax_private.price_point_writes w
      where w.profile_id = v_profile and w.venue_id = v_write.venue_id and w.price_pennies = v_write.price_pennies
        and w.id <> v_write.id
        and w.written_at between v_write.written_at - interval '30 days' and v_write.written_at + interval '30 days'
        and not w.rejected
    ) then return new; end if;

    -- Reversals keep their spent cap and cooldown.
    if exists (
      select 1 from pubmax_private.price_point_writes w join pubmax_private.price_points_ledger l on l.write_id = w.id
      where w.profile_id = v_profile and w.venue_id = new.venue_id and l.reason = 'logged'
        and l.created_at > v_now - interval '24 hours'
    ) then return new; end if;
    perform pubmax_private.credit_price_points(v_write.id, v_profile, 'logged',
      5 + case when v_write.refresh_bonus then 5 else 0 end
        + case when new.receipt_photo_key is not null then 5 else 0 end, v_now);
  end if;

  if tg_op = 'UPDATE' and new.moderated_at is not null
    and (old.moderated_at is distinct from new.moderated_at or old.status <> new.status) then
    if new.status = 'hidden' then
      perform pubmax_private.reverse_price_points(v_write.id);
    elsif new.status = 'visible' and not v_write.rejected then
      delete from pubmax_private.price_points_ledger where write_id = v_write.id and reason = 'reversed';
    end if;
  end if;
  if not v_write.rejected and (new.price_evidence = 'receipt' or new.confirmation_id is not null)
    and exists (select 1 from pubmax_private.price_points_ledger where write_id = v_write.id and reason = 'logged')
    and not exists (select 1 from pubmax_private.price_points_ledger where write_id = v_write.id and reason = 'reversed')
    and (tg_op = 'INSERT' or
      (old.price_evidence is distinct from 'receipt' and old.confirmation_id is null)) then
    perform pubmax_private.credit_price_points(v_write.id, v_profile, 'checked', 10, v_now);
  end if;
  return new;
end $$;
create trigger price_points_award after insert or update of status, moderated_at, price_evidence, confirmation_id
on public.pint_drops for each row execute function pubmax_private.award_pint_price_points();

create function public.read_price_points(p_profile_id uuid, p_after_drop_id uuid default null)
returns table(drop_id uuid, logged integer, checked integer)
language sql stable security definer set search_path = '' as $$
  select w.drop_id,
    case when bool_or(l.reason = 'reversed') then 0 else coalesce(max(l.points) filter (where l.reason = 'logged'), 0) end,
    case when bool_or(l.reason = 'reversed') then 0 else coalesce(max(l.points) filter (where l.reason = 'checked'), 0) end
  from pubmax_private.price_point_writes w left join pubmax_private.price_points_ledger l on l.write_id = w.id
  where w.profile_id = p_profile_id and w.drop_id is not null
    and (p_after_drop_id is null or w.drop_id > p_after_drop_id)
  group by w.id order by w.drop_id limit 500
$$;

create function public.price_points_earned(p_drop_id uuid, p_profile_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.points), 0)::integer
  from pubmax_private.price_points_ledger l join pubmax_private.price_point_writes w on w.id = l.write_id
  where w.drop_id = p_drop_id and w.profile_id = p_profile_id
$$;

revoke all on function pubmax_private.capture_price_points_write(), pubmax_private.award_pint_price_points(),
  pubmax_private.reverse_price_points(bigint), pubmax_private.credit_price_points(bigint, uuid, text, integer, timestamptz),
  pubmax_private.previous_price_points(text, timestamptz, uuid, uuid)
from public, anon, authenticated, service_role;
revoke all on function public.read_price_points(uuid, uuid), public.price_points_earned(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.read_price_points(uuid, uuid), public.price_points_earned(uuid, uuid)
  to service_role;

commit;
