-- Confirmed visits to a pub, and what the pub gives for them.
-- Apply only on the captain's instruction.
--
-- One confirmed visit is one point, at most one a London day, spent only at
-- the pub that confirmed it. Nothing here records what a guest drank.
begin;

create table public.pub_rewards (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  kind text not null check (kind in ('soft_drink', 'hot_drink', 'snack', 'pudding', 'drink')),
  visits integer not null check (visits between 2 and 20),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index pub_rewards_one_live_kind_idx
  on public.pub_rewards (venue_id, kind) where ended_at is null;

create table public.pub_visits (
  user_id uuid not null references auth.users (id) on delete cascade,
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  visit_day date not null,
  primary key (user_id, venue_id, visit_day)
);
create index pub_visits_venue_day_idx on public.pub_visits (venue_id, visit_day);

create table public.pub_reward_uses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  venue_id text not null,
  reward_id uuid not null references public.pub_rewards (id),
  visits integer not null check (visits > 0),
  used_at timestamptz not null default now()
);
create index pub_reward_uses_user_idx on public.pub_reward_uses (user_id, venue_id);
create index pub_reward_uses_reward_idx on public.pub_reward_uses (reward_id);

-- The code on a guest's phone. A new one replaces the last at that pub.
create table public.pub_visit_codes (
  user_id uuid not null references auth.users (id) on delete cascade,
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  code text not null unique check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  reward_id uuid references public.pub_rewards (id),
  expires_at timestamptz not null,
  primary key (user_id, venue_id)
);
create index pub_visit_codes_reward_idx on public.pub_visit_codes (reward_id);

do $$
declare t text;
begin
  foreach t in array array['pub_rewards', 'pub_visits', 'pub_reward_uses', 'pub_visit_codes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I as restrictive for all to anon, authenticated using (false) with check (false)', t || '_client_deny', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to service_role', t);
    if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
      execute format('revoke all on public.%I from posthog_reader', t);
    end if;
  end loop;
end $$;
grant insert, update on public.pub_rewards to service_role;
grant insert, update on public.pub_visit_codes to service_role;

-- Staff enter a code. It works once. It counts today's visit, then spends the
-- points when the guest asked for a reward. `p_venue_ids` holds every id the
-- pub has been stored under. No row back means the code is not good here.
create function public.use_pub_visit_code(p_code text, p_venue_ids text[])
returns table (outcome text, visits integer, kind text)
language plpgsql security definer set search_path = '' as $$
declare
  held public.pub_visit_codes;
  reward public.pub_rewards;
  today date := (now() at time zone 'Europe/London')::date;
  added integer;
  balance integer;
begin
  delete from public.pub_visit_codes c
    where c.code = p_code and c.venue_id = any (p_venue_ids) and c.expires_at > now()
    returning c.* into held;
  if not found then return; end if;
  -- One guest's points change one at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(held.user_id::text, 327));

  if not exists (select 1 from public.pub_visits v
    where v.user_id = held.user_id and v.venue_id = any (p_venue_ids) and v.visit_day = today) then
    insert into public.pub_visits (user_id, venue_id, visit_day) values (held.user_id, held.venue_id, today);
    added := 1;
  else
    added := 0;
  end if;
  select (select count(*) from public.pub_visits v
      where v.user_id = held.user_id and v.venue_id = any (p_venue_ids))
    - (select coalesce(sum(u.visits), 0) from public.pub_reward_uses u
      where u.user_id = held.user_id and u.venue_id = any (p_venue_ids)) into balance;

  if held.reward_id is null then
    return query select case added when 1 then 'visit' else 'already' end, balance, null::text;
    return;
  end if;
  select * into reward from public.pub_rewards r where r.id = held.reward_id and r.ended_at is null;
  if not found or balance < reward.visits then
    return query select 'no_reward'::text, balance, null::text;
    return;
  end if;
  insert into public.pub_reward_uses (user_id, venue_id, reward_id, visits)
    values (held.user_id, held.venue_id, reward.id, reward.visits);
  return query select 'reward'::text, balance - reward.visits, reward.kind;
end $$;
revoke all on function public.use_pub_visit_code(text, text[]) from public, anon, authenticated;
grant execute on function public.use_pub_visit_code(text, text[]) to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on function public.use_pub_visit_code(text, text[]) from posthog_reader';
  end if;
end $$;

commit;
