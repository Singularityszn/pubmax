-- The parts of a pub that the pub names, and whether each is free, held or full.
-- Apply only on the captain's instruction.
--
-- Staff set the state by hand. Nothing here names a guest.
begin;

create table public.venue_areas (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  name text not null check (char_length(name) between 1 and 40),
  seats integer check (seats between 1 and 500),
  state text not null default 'free' check (state in ('free', 'held', 'full')),
  revision integer not null default 0 check (revision >= 0),
  state_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index venue_areas_name_idx on public.venue_areas (venue_id, lower(name));

alter table public.venue_areas enable row level security;
create policy venue_areas_client_deny on public.venue_areas
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.venue_areas from public, anon, authenticated, service_role;
grant select, delete on public.venue_areas to service_role;

-- A pub keeps at most twelve areas, each under its own name. `p_venue_ids`
-- holds every id the pub has been stored under. No row back means the name is
-- taken or the list is full.
create function public.add_venue_area(p_venue_id text, p_venue_ids text[], p_name text, p_seats integer)
returns setof public.venue_areas
language plpgsql security definer set search_path = '' as $$
begin
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids)) then return; end if;
  -- One pub's list changes one add at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 330));
  if (select count(*) from public.venue_areas a where a.venue_id = any (p_venue_ids)) >= 12
    or exists (select 1 from public.venue_areas a
      where a.venue_id = any (p_venue_ids) and lower(a.name) = lower(p_name)) then
    return;
  end if;
  return query insert into public.venue_areas as a (venue_id, name, seats)
    values (p_venue_id, p_name, p_seats) returning a.*;
end $$;

-- One tap. It lands only on the state and revision the tapper saw, so the
-- second of two taps at once changes nothing and reads back no row.
create function public.set_venue_area_state(
  p_id uuid, p_venue_ids text[], p_from text, p_revision integer, p_to text
) returns setof public.venue_areas
language sql security definer set search_path = '' as $$
  update public.venue_areas a
    set state = p_to, revision = a.revision + 1, state_at = now()
    where a.id = p_id and a.venue_id = any (p_venue_ids)
      and a.state = p_from and a.revision = p_revision and p_to <> p_from
    returning a.*;
$$;

revoke all on function public.add_venue_area(text, text[], text, integer) from public, anon, authenticated;
revoke all on function public.set_venue_area_state(uuid, text[], text, integer, text) from public, anon, authenticated;
grant execute on function public.add_venue_area(text, text[], text, integer) to service_role;
grant execute on function public.set_venue_area_state(uuid, text[], text, integer, text) to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on public.venue_areas from posthog_reader';
    execute 'revoke all on function public.add_venue_area(text, text[], text, integer) from posthog_reader';
    execute 'revoke all on function public.set_venue_area_state(uuid, text[], text, integer, text) from posthog_reader';
  end if;
end $$;

commit;
