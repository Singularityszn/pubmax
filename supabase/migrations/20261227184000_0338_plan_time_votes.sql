begin;

create table pubmax_private.plan_time_polls (
  plan_id uuid primary key references public.plans(id) on delete cascade,
  host_id uuid not null references public.plan_crew_members(id) on delete cascade,
  starts timestamptz[] check (cardinality(starts) between 2 and 3),
  expires_at timestamptz not null
);
create index plan_time_expiry on pubmax_private.plan_time_polls(expires_at);
create index plan_time_host on pubmax_private.plan_time_polls(host_id);

create table pubmax_private.plan_time_ballots (
  plan_id uuid not null references pubmax_private.plan_time_polls(plan_id) on delete cascade,
  account_id uuid not null references auth.users(id) on delete cascade,
  option_index smallint not null check (option_index between 0 and 2),
  primary key (plan_id,account_id)
);
create index plan_time_account on pubmax_private.plan_time_ballots(account_id);
alter table pubmax_private.plan_time_polls enable row level security;
alter table pubmax_private.plan_time_ballots enable row level security;
revoke all on pubmax_private.plan_time_polls, pubmax_private.plan_time_ballots
  from public, anon, authenticated, service_role;

create function pubmax_private.retire_plan_time_vote()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'plans' then
    delete from pubmax_private.plan_time_polls where plan_id = old.id;
  else
    delete from pubmax_private.plan_time_polls where host_id = old.id;
    delete from pubmax_private.plan_time_ballots where plan_id = old.plan_id and account_id = old.user_id;
  end if;
  return null;
end;
$$;
revoke all on function pubmax_private.retire_plan_time_vote() from public, anon, authenticated, service_role;

create trigger plan_change_retires_time_vote after update on public.plans for each row
  when (new.start_time is distinct from old.start_time or new.route_revision <> old.route_revision
    or new.invite_token <> old.invite_token or new.status in ('completed','abandoned')
    or new.ending is not null or new.social_owner_account_id is not null)
  execute function pubmax_private.retire_plan_time_vote();
create trigger plan_departure_retires_time_vote after update of membership_revoked_at,user_id on public.plan_crew_members
  for each row when (new.membership_revoked_at is not null or (old.user_id is not null and new.user_id is distinct from old.user_id))
  execute function pubmax_private.retire_plan_time_vote();

-- Host confirmation, replacement of a ballot and link rotation share the Plan's lock.
create function public.plan_time_vote_atomic(
  p_plan_id uuid, p_host_id uuid, p_host_hash text, p_invite_token text, p_account_id uuid,
  p_action text, p_starts timestamptz[], p_index integer, p_choice timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  night public.plans%rowtype;
  poll pubmax_private.plan_time_polls%rowtype;
  at_time timestamptz;
  changed boolean := false;
  closed constant jsonb := '{"status":"closed"}';
  forbidden constant jsonb := '{"status":"forbidden"}';
  missing constant jsonb := '{"status":"missing"}';
begin
  select * into night from public.plans where id = p_plan_id and social_owner_account_id is null for update;
  if not found then return missing; end if;
  if p_host_id is not null then
    if p_account_id is not null or p_invite_token is not null or p_host_id is distinct from (
      select id from public.plan_crew_members where plan_id = p_plan_id and membership_revoked_at is null
        order by joined_at, id limit 1
    ) or not exists (
      select 1 from public.plan_crew_members where id=p_host_id and plan_id=p_plan_id
        and membership_revoked_at is null and token_hash=p_host_hash for share
    ) then return forbidden; end if;
  elsif night.invite_token is distinct from p_invite_token then
    return missing;
  elsif p_account_id is not null then
    -- A guest may vote before joining. If a seat exists, serialize with its removal.
    perform 1 from public.plan_crew_members where plan_id=p_plan_id and user_id=p_account_id for share;
    if exists (
      select 1 from public.plan_crew_members where plan_id=p_plan_id and user_id=p_account_id and membership_revoked_at is not null
    ) then return forbidden; end if;
  end if;

  at_time := clock_timestamp();
  delete from pubmax_private.plan_time_polls where plan_id=p_plan_id and expires_at <= at_time;
  if night.status in ('completed','abandoned') or night.ending is not null or
    not exists (select 1 from public.plan_stops where plan_id=p_plan_id) then
    if p_action <> 'read' then return closed; end if;
  else
    select * into poll from pubmax_private.plan_time_polls where plan_id=p_plan_id for update;
    if p_action = 'start' then
      if p_host_id is null then return forbidden; end if;
      if poll.plan_id is not null or night.start_time <= at_time
        or exists (select 1 from public.plan_shortlists where plan_id=p_plan_id)
        or exists (select 1 from public.plan_invite_rsvps where plan_id=p_plan_id and status in ('going','maybe'))
        then return closed; end if;
      if p_starts is null or cardinality(p_starts) not between 2 and 3
        or (select count(distinct t) from unnest(p_starts) t where t > at_time and isfinite(t)) <> cardinality(p_starts)
        then return closed; end if;
      insert into pubmax_private.plan_time_polls(plan_id,host_id,starts,expires_at)
        values(p_plan_id,p_host_id,p_starts,least(at_time+interval '168 hours',(select max(t) from unnest(p_starts) t)))
        returning * into poll;
    elsif p_action in ('vote','withdraw','confirm') then
      if p_action='confirm' and p_host_id is null then return forbidden; end if;
      if p_action <> 'confirm' and p_account_id is null then return forbidden; end if;
      if p_choice is null or poll.starts[p_index+1] is distinct from p_choice
        or (p_action <> 'withdraw' and p_choice <= at_time) then return closed; end if;
      if p_action='withdraw' then
        delete from pubmax_private.plan_time_ballots
          where plan_id=p_plan_id and account_id=p_account_id and option_index=p_index;
        if not found then return closed; end if;
      elsif p_action='vote' then
        if (select count(*) from pubmax_private.plan_time_ballots where plan_id=p_plan_id and account_id<>p_account_id)>=200
          then return closed; end if;
        insert into pubmax_private.plan_time_ballots values(p_plan_id,p_account_id,p_index)
          on conflict(plan_id,account_id) do update set option_index=excluded.option_index;
      else
        if poll.host_id<>p_host_id then return forbidden; end if;
        changed := night.start_time is distinct from p_choice;
        delete from pubmax_private.plan_time_polls where plan_id=p_plan_id;
        update public.plans set start_time=p_choice, night_context =
          case when jsonb_typeof(night_context->'__planEdit')='object'
            then jsonb_set(night_context,'{__planEdit,startTime}',to_jsonb(p_choice))
            else night_context end
          where id=p_plan_id returning * into night;
        -- The marker contains no choices or voters, even when the time did not change.
        insert into pubmax_private.plan_time_polls(plan_id,host_id,expires_at)
          values(p_plan_id,p_host_id,p_choice) returning * into poll;
      end if;
    elsif p_action is distinct from 'read' then return forbidden;
    end if;
  end if;

  return jsonb_build_object('status','ok','changed',changed,'startTime',night.start_time,
    'confirmed',poll.plan_id is not null and poll.starts is null,'starts',poll.starts,
    'counts',array(select (select count(*) from pubmax_private.plan_time_ballots
      where plan_id=p_plan_id and option_index=i-1) from generate_subscripts(poll.starts,1) i order by i),
    'mine',(select option_index from pubmax_private.plan_time_ballots where plan_id=p_plan_id and account_id=p_account_id));
end;
$$;
revoke all on function public.plan_time_vote_atomic(uuid,uuid,text,text,uuid,text,timestamptz[],integer,timestamptz)
  from public, anon, authenticated;
grant execute on function public.plan_time_vote_atomic(uuid,uuid,text,text,uuid,text,timestamptz[],integer,timestamptz)
  to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname='posthog_reader') then
    revoke all on function public.plan_time_vote_atomic(uuid,uuid,text,text,uuid,text,timestamptz[],integer,timestamptz) from posthog_reader;
    revoke all on pubmax_private.plan_time_ballots,pubmax_private.plan_time_polls from posthog_reader;
  end if;
  perform cron.schedule('pubmax-prune-plan-time-votes','13 * * * *',
    $job$delete from pubmax_private.plan_time_polls where expires_at <= now()$job$);
end $$;
-- A repeat can be dropped only while it is still the host's private draft.
-- Take the join lock before the Plan row, in the same order as invite replies.
create function public.cancel_repeat_plan(
  p_plan_id uuid, p_host_id uuid, p_token_hash text, p_title text,
  p_start timestamptz, p_venues text[], p_invite_token text
) returns text language plpgsql security definer set search_path = '' as $$
declare night public.plans%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('plan:join:' || p_plan_id::text, 0));
  select * into night from public.plans where id=p_plan_id and social_owner_account_id is null for update;
  if not found or not exists (
    select 1 from public.plan_crew_members where plan_id=p_plan_id and id=p_host_id
      and token_hash=p_token_hash and user_id is not null and membership_revoked_at is null
      and id=(select id from public.plan_crew_members where plan_id=p_plan_id order by joined_at,id limit 1)
  ) then return 'forbidden'; end if;
  if night.status='abandoned' then return 'ok'; end if;
  if night.status not in ('draft','ready') or night.start_time<=now()
    or night.title is distinct from p_title or night.start_time is distinct from p_start
    or night.invite_token is distinct from p_invite_token
    or p_venues is distinct from (select array_agg(venue_id order by position) from public.plan_stops where plan_id=p_plan_id)
    or exists (select 1 from public.plan_crew_members where plan_id=p_plan_id and id<>p_host_id)
    or exists (select 1 from public.plan_invite_rsvps where plan_id=p_plan_id)
    or exists (select 1 from public.plan_shortlists where plan_id=p_plan_id)
    or exists (select 1 from pubmax_private.plan_time_polls where plan_id=p_plan_id)
    or exists (select 1 from public.messages where attachment_plan_id=p_plan_id)
  then return 'conflict'; end if;
  return public.update_legacy_plan_status_context_atomic(p_plan_id,p_token_hash,'abandoned',null);
end;
$$;
revoke all on function public.cancel_repeat_plan(uuid,uuid,text,text,timestamptz,text[],text) from public,anon,authenticated;
grant execute on function public.cancel_repeat_plan(uuid,uuid,text,text,timestamptz,text[],text) to service_role;

-- A guest may have resolved the link before the host cancelled or opened a time vote.
create function pubmax_private.guard_cancelled_invite_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  night_status text;
  starts_at timestamptz;
  expected timestamptz;
begin
  select status, start_time into night_status, starts_at from public.plans where id=new.plan_id for update;
  if night_status='abandoned' then
    raise exception 'plan_cancelled' using errcode='PM338';
  end if;
  expected := (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-pubmax-rsvp-start')::timestamptz;
  if new.status in ('going','maybe') and expected is not null
      and date_trunc('milliseconds', starts_at) is distinct from expected then
    raise exception 'plan_time_changed' using errcode='PMTIM';
  end if;
  if new.status in ('going','maybe') and exists (
    select 1 from pubmax_private.plan_time_polls where plan_id=new.plan_id
      and starts is not null and expires_at > clock_timestamp()
  ) then
    raise exception 'time_vote_open' using errcode='PMVOT';
  end if;
  return new;
end;
$$;
revoke all on function pubmax_private.guard_cancelled_invite_reply() from public,anon,authenticated,service_role;
create trigger refuse_cancelled_plan_reply before insert or update of status on public.plan_invite_rsvps
  for each row execute function pubmax_private.guard_cancelled_invite_reply();
commit;
