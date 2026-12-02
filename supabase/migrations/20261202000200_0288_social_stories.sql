begin;

create table public.social_stories (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null default gen_random_uuid(),
  author_profile_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('photo', 'video')),
  caption text not null default '' check (char_length(caption) <= 180),
  venue_id text,
  venue_name text,
  duration_seconds numeric check (duration_seconds between 0.01 and 60),
  request_digest text not null check (request_digest ~ '^[0-9a-f]{64}$'),
  state text not null default 'uploading' check (state in ('uploading', 'pending', 'approved', 'rejected', 'deleted')),
  review_revision integer not null default 0 check (review_revision >= 0),
  created_at timestamptz not null default now(),
  unique (author_profile_id, request_id),
  check ((venue_id is null) = (venue_name is null)),
  check ((kind = 'video') = (duration_seconds is not null))
);

create index social_stories_created_idx on public.social_stories (created_at desc, id);
create index social_stories_author_idx on public.social_stories (author_profile_id, created_at desc);

create table public.social_story_activity (
  story_id uuid not null references public.social_stories(id) on delete cascade,
  viewer_profile_id uuid not null references public.profiles(id) on delete cascade,
  seen_at timestamptz,
  hidden boolean not null default false,
  reported_at timestamptz,
  primary key (story_id, viewer_profile_id)
);

create index social_story_activity_viewer_idx on public.social_story_activity (viewer_profile_id);
create index social_story_report_idx on public.social_story_activity (story_id) where reported_at is not null;

create trigger social_stories_refuse_deleted_author before insert or update of state on public.social_stories
  for each row execute function public._refuse_deleted_author_write('author_profile_id');
create trigger social_story_activity_refuse_deleted_viewer before insert on public.social_story_activity
  for each row execute function public._refuse_deleted_author_write('viewer_profile_id');

alter table public.social_stories enable row level security;
alter table public.social_story_activity enable row level security;
revoke all on table public.social_stories, public.social_story_activity from public, anon, authenticated;
grant select, insert, update, delete on table public.social_stories, public.social_story_activity to service_role;

create function public.read_social_stories(p_viewer uuid, p_story uuid default null)
returns table (
  id uuid, author_id uuid, author_handle text, author_name text, avatar_generation uuid, kind text, caption text, venue_name text,
  duration_seconds numeric, state text, created_at timestamptz, expires_at timestamptz, owned boolean, seen boolean
)
language sql stable set search_path = '' as $$
  select story.id, author.id, author.handle, author.display_name,
    case when author.avatar_moderation_state = 'approved' and author.avatar_object_key is not null then author.avatar_generation end,
    story.kind, story.caption, story.venue_name,
    story.duration_seconds, story.state, story.created_at, story.created_at + interval '24 hours',
    author.id = p_viewer, activity.seen_at is not null
  from public.social_stories story
  join public.profiles author on author.id = story.author_profile_id and author.tombstoned_at is null
  join public.private_social_accounts owner on owner.profile_id = author.id and owner.ownership_state = 'active'
  join public.private_social_accounts viewer on viewer.profile_id = p_viewer and viewer.ownership_state = 'active'
  left join public.social_story_activity activity on activity.story_id = story.id and activity.viewer_profile_id = p_viewer
  where story.created_at > now() - interval '24 hours'
    and (p_story is null or story.id = p_story)
    and (
      (author.id = p_viewer and story.state in ('approved', 'pending', 'rejected'))
      or (author.id <> p_viewer and story.state = 'approved' and not coalesce(activity.hidden, false)
        and not public.social_interaction_blocked(p_viewer, author.id)
        and not exists (select 1 from public.social_mutes where muter_profile_id = p_viewer and muted_profile_id = author.id)
        and (
          exists (select 1 from public.follows where follower_id = p_viewer and followee_id = author.id)
          or exists (
            select 1 from public.social_crew_members mine
            join public.social_crew_members theirs on theirs.crew_id = mine.crew_id
            where mine.social_account_id = viewer.id and theirs.social_account_id = owner.id
              and mine.state = 'active' and theirs.state = 'active'
          )
        )
        and (author.visibility = 'public' or exists (
          select 1 from public.follows outbound
          join public.follows inbound on inbound.follower_id = outbound.followee_id and inbound.followee_id = outbound.follower_id
          where outbound.follower_id = p_viewer and outbound.followee_id = author.id
        ))
      )
    )
  order by (author.id = p_viewer) desc, story.created_at desc, story.id
  limit 200;
$$;

create or replace function public.create_social_video_upload(
  p_owner_profile_id uuid, p_content_type text, p_declared_bytes bigint
)
returns table(upload_id uuid, object_key text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
  v_ext text;
begin
  v_ext := case p_content_type
    when 'video/mp4' then 'mp4'
    when 'video/webm' then 'webm'
    when 'video/quicktime' then 'mov'
  end;
  if v_ext is null then raise exception 'invalid Social video type'; end if;
  if p_declared_bytes is null or p_declared_bytes < 1 or p_declared_bytes > 104857600 then
    raise exception 'invalid Social video size';
  end if;
  if (select count(*) from public.social_video_uploads u
       where u.owner_profile_id = p_owner_profile_id
         and u.claimed_post_id is null
         and not u.source_cleanup_due
         and u.expires_at > now()) >= 5 then
    raise exception 'too many open Social video uploads';
  end if;
  return query
    insert into public.social_video_uploads as u (id, owner_profile_id, object_key, content_type, declared_bytes)
    values (v_id, p_owner_profile_id, 'social-video/' || v_id || '/video.' || v_ext, p_content_type, p_declared_bytes)
    returning u.id, u.object_key;
end;
$$;

create or replace function public.attach_social_post_video(
  p_post_id uuid, p_owner_profile_id uuid, p_upload_id uuid, p_byte_size bigint, p_duration_seconds numeric
)
returns table(post_id uuid, review_state text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts%rowtype;
  v_upload public.social_video_uploads%rowtype;
begin
  select * into v_post from public.social_posts where id = p_post_id for update;
  if not found or v_post.author_profile_id <> p_owner_profile_id or v_post.status = 'removed' then
    raise exception 'Social video post not found';
  end if;
  select * into v_upload from public.social_video_uploads where id = p_upload_id for update;
  if found and v_upload.owner_profile_id = p_owner_profile_id and v_upload.claimed_post_id = p_post_id then
    return query select v.post_id, v.review_state from public.social_post_videos v where v.post_id = p_post_id;
    return;
  end if;
  if not found or v_upload.owner_profile_id <> p_owner_profile_id
     or v_upload.claimed_post_id is not null or v_upload.source_cleanup_due or v_upload.expires_at <= now() then
    raise exception 'Social video upload not found';
  end if;
  if p_byte_size is null or p_byte_size < 1 or p_byte_size > v_upload.declared_bytes then
    raise exception 'invalid Social video size';
  end if;
  if p_duration_seconds is not null and (p_duration_seconds <= 0 or p_duration_seconds > 600) then
    raise exception 'invalid Social video duration';
  end if;
  update public.social_video_uploads set claimed_post_id = p_post_id where id = p_upload_id;
  return query
    insert into public.social_post_videos as v
      (post_id, author_profile_id, upload_id, object_key, content_type, byte_size, duration_seconds)
    values
      (p_post_id, p_owner_profile_id, p_upload_id, v_upload.object_key, v_upload.content_type, p_byte_size, p_duration_seconds)
    returning v.post_id, v.review_state;
end;
$$;

create function public.complete_social_story_upload(p_author uuid, p_story uuid, p_state text, p_upload uuid default null)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_story public.social_stories;
begin
  if p_state not in ('approved', 'pending') or p_state is null then return false; end if;
  select * into v_story from public.social_stories
    where id = p_story and author_profile_id = p_author and state = 'uploading'
      and created_at > now() - interval '24 hours' for update;
  if not found then return false; end if;
  if v_story.kind = 'video' then
    if p_state <> 'pending' or p_upload is null then return false; end if;
    update public.social_video_uploads set source_cleanup_due = true
      where id = p_upload and owner_profile_id = p_author and claimed_post_id is null
        and not source_cleanup_due and expires_at > now();
    if not found then raise exception 'Social video upload not found'; end if;
  elsif p_upload is not null then
    return false;
  end if;
  update public.social_stories set state = p_state where id = p_story;
  return true;
end;
$$;

create function public.act_on_social_story(p_viewer uuid, p_story uuid, p_action text)
returns boolean language plpgsql set search_path = '' as $$
begin
  if p_action = 'delete' then
    update public.social_stories set state = 'deleted'
      where id = p_story and author_profile_id = p_viewer and state <> 'uploading';
    return found;
  end if;
  if p_action not in ('seen', 'hide', 'report') or p_action is null then return false; end if;
  perform 1 from public.social_stories where id = p_story for update;
  if not exists (select 1 from public.read_social_stories(p_viewer, p_story) where not owned) then return false; end if;
  insert into public.social_story_activity as activity (story_id, viewer_profile_id, seen_at, hidden, reported_at)
    values (p_story, p_viewer, case when p_action = 'seen' then now() end,
      p_action <> 'seen', case when p_action = 'report' then now() end)
    on conflict (story_id, viewer_profile_id) do update set
      seen_at = coalesce(activity.seen_at, excluded.seen_at),
      hidden = activity.hidden or excluded.hidden,
      reported_at = coalesce(activity.reported_at, excluded.reported_at);
  if p_action = 'report' then
    update public.social_stories set review_revision = review_revision + 1 where id = p_story;
  end if;
  return true;
end;
$$;

create function public.read_social_story_viewers(p_author uuid, p_story uuid)
returns table (handle text, seen_at timestamptz) language sql stable set search_path = '' as $$
  select profile.handle, activity.seen_at
  from public.read_social_stories(p_author, p_story) story
  join public.social_story_activity activity on activity.story_id = story.id and activity.seen_at is not null
  join public.profiles profile on profile.id = activity.viewer_profile_id and profile.tombstoned_at is null
  where story.owned and not public.social_interaction_blocked(p_author, profile.id)
  order by activity.seen_at desc, profile.id
  limit 200;
$$;

create function public.social_stories_for_review()
returns table (id uuid, kind text, caption text, created_at timestamptz, reported boolean, review_revision integer)
language sql stable set search_path = '' as $$
  select story.id, story.kind, story.caption, story.created_at, story.state = 'approved', story.review_revision
  from public.social_stories story
  where story.created_at > now() - interval '24 hours' and (story.state = 'pending'
    or (story.state = 'approved' and exists (
      select 1 from public.social_story_activity where story_id = story.id and reported_at is not null
    )))
  order by story.created_at, story.id
  limit 50;
$$;

create function public.review_social_story(p_story uuid, p_decision text, p_expected_revision integer)
returns boolean language plpgsql set search_path = '' as $$
begin
  if p_decision not in ('approved', 'rejected') or p_decision is null then return false; end if;
  update public.social_stories set state = p_decision, review_revision = review_revision + 1 where id = p_story
    and review_revision = p_expected_revision
    and created_at > now() - interval '24 hours'
    and (state = 'pending' or (state = 'approved' and exists (
      select 1 from public.social_story_activity where story_id = p_story and reported_at is not null
    )));
  if not found then return false; end if;
  update public.social_story_activity set reported_at = null where story_id = p_story and reported_at is not null;
  return true;
end;
$$;

create function public.social_stories_for_cleanup(p_limit integer)
returns table (id uuid, kind text) language sql stable set search_path = '' as $$
  select story.id, story.kind from public.social_stories story
  left join public.profiles author on author.id = story.author_profile_id
  where story.created_at <= now() - interval '24 hours'
    or (story.created_at < now() - interval '10 minutes' and (
      story.state = 'deleted' or author.id is null or author.tombstoned_at is not null
    ))
  order by story.created_at, story.id
  limit greatest(1, least(p_limit, 200));
$$;

revoke all on function public.read_social_stories(uuid, uuid), public.act_on_social_story(uuid, uuid, text),
  public.complete_social_story_upload(uuid, uuid, text, uuid),
  public.read_social_story_viewers(uuid, uuid), public.social_stories_for_review(),
  public.review_social_story(uuid, text, integer), public.social_stories_for_cleanup(integer) from public, anon, authenticated;
grant execute on function public.read_social_stories(uuid, uuid), public.act_on_social_story(uuid, uuid, text),
  public.complete_social_story_upload(uuid, uuid, text, uuid),
  public.read_social_story_viewers(uuid, uuid), public.social_stories_for_review(),
  public.review_social_story(uuid, text, integer), public.social_stories_for_cleanup(integer) to service_role;

commit;
