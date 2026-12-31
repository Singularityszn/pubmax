-- One short-lived grant per chosen friend. Losing either follow permanently ends it.
begin;

create table pubmax_private.friend_availability (
  owner_id uuid not null,
  viewer_id uuid not null,
  revision uuid not null,
  days date[] not null check (cardinality(days) between 1 and 3 and array_position(days, null) is null),
  area_slug text check (length(area_slug) between 1 and 96),
  primary key (owner_id, viewer_id),
  foreign key (owner_id, viewer_id) references public.follows(follower_id, followee_id) on delete cascade,
  foreign key (viewer_id, owner_id) references public.follows(follower_id, followee_id) on delete cascade
);
create index friend_availability_viewer on pubmax_private.friend_availability(viewer_id, owner_id);
alter table pubmax_private.friend_availability enable row level security;
revoke all on pubmax_private.friend_availability from public, anon, authenticated, service_role;

-- A block need not remove a follow. Account deletion leaves a tombstone.
create function pubmax_private.retire_friend_availability() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'social_blocks' then
    -- Serialise a block with an in-flight share, even when neither has committed a grant yet.
    perform 1 from public.profiles where id in (new.blocker_profile_id, new.blocked_profile_id)
      order by id for no key update;
    delete from pubmax_private.friend_availability
      where (owner_id, viewer_id) in ((new.blocker_profile_id, new.blocked_profile_id),
                                     (new.blocked_profile_id, new.blocker_profile_id));
  else
    delete from pubmax_private.friend_availability where owner_id = old.id or viewer_id = old.id;
  end if;
  return new;
end;
$$;
revoke all on function pubmax_private.retire_friend_availability() from public, anon, authenticated, service_role;
create trigger retire_blocked_availability after insert on public.social_blocks
  for each row execute function pubmax_private.retire_friend_availability();
create trigger retire_departed_availability after update of user_id, tombstoned_at on public.profiles
  for each row when (old.user_id is distinct from new.user_id or new.tombstoned_at is not null)
  execute function pubmax_private.retire_friend_availability();

create function public.friend_availability_for(p_profile uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'owner', owner_id, 'viewer', viewer_id, 'revision', revision, 'days', days, 'areaSlug', area_slug
  )), '[]'::jsonb)
  from pubmax_private.friend_availability a
  where (now() at time zone 'Europe/London')::date <= any(days)
    and (owner_id = p_profile or (viewer_id = p_profile and not exists (
      select 1 from public.social_blocks b where (b.blocker_profile_id, b.blocked_profile_id)
        in ((a.owner_id, a.viewer_id), (a.viewer_id, a.owner_id))
    )));
$$;

create function public.replace_friend_availability(
  p_profile uuid, p_expected uuid, p_viewers uuid[], p_days date[], p_area_slug text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/London')::date;
  next_revision uuid := gen_random_uuid();
  current_revision uuid;
begin
  perform 1 from public.profiles where id = p_profile or id = any(p_viewers) order by id for no key update;
  if not exists (select 1 from public.profiles where id = p_profile and user_id is not null and tombstoned_at is null)
    then return false; end if;
  select revision into current_revision from pubmax_private.friend_availability
    where owner_id = p_profile and today <= any(days) limit 1;
  if current_revision is distinct from p_expected then return false; end if;
  if p_viewers is not null then
    if cardinality(p_viewers) not between 1 and 60 or p_profile = any(p_viewers) or p_days is null or
        cardinality(p_days) not between 1 and 3 or array_position(p_days, null) is not null or
        exists (select 1 from unnest(p_days) d where d < today or d > today + 6) then return false; end if;
    if exists (
      select 1 from unnest(p_viewers) v
      where not exists (select 1 from public.profiles where id = v and user_id is not null and tombstoned_at is null)
        or exists (select 1 from public.social_blocks where (blocker_profile_id, blocked_profile_id)
          in ((p_profile, v), (v, p_profile)))
        or exists (select 1 from public.social_mutes where (muter_profile_id, muted_profile_id)
          in ((p_profile, v), (v, p_profile)))
    ) then return false; end if;
  end if;
  delete from pubmax_private.friend_availability where owner_id = p_profile;
  if p_viewers is not null then
    insert into pubmax_private.friend_availability(owner_id, viewer_id, revision, days, area_slug)
      select p_profile, v, next_revision, p_days, p_area_slug from unnest(p_viewers) v;
  end if;
  return true;
exception when foreign_key_violation or unique_violation then
  return false;
end;
$$;

revoke all on function public.friend_availability_for(uuid),
  public.replace_friend_availability(uuid, uuid, uuid[], date[], text) from public, anon, authenticated;
grant execute on function public.friend_availability_for(uuid),
  public.replace_friend_availability(uuid, uuid, uuid[], date[], text) to service_role;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on pubmax_private.friend_availability from posthog_reader;
    revoke all on function public.friend_availability_for(uuid),
      public.replace_friend_availability(uuid, uuid, uuid[], date[], text) from posthog_reader;
  end if;
  perform cron.schedule('pubmax-prune-friend-availability', '7 * * * *',
    $job$delete from pubmax_private.friend_availability where (now() at time zone 'Europe/London')::date > all(days)$job$);
end $$;

commit;
