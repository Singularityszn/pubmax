-- The Social feed reads one page (0331). Apply AFTER 0303.
-- Captain applies; agents ship SQL only.
--
-- Reverse: supabase/migrations/rollback/20261227040000_0331_social_feed_one_page_rollback.sql
--
-- WHAT WAS WRONG. `read_social_post_feed` from 0303 tested every post through
-- `social_post_readable` and built the JSON projection for each one before it
-- applied the page limit. The status tests sat inside that function, so no
-- feed index could be used. The cost grew with the whole table.
--
-- WHAT THIS DOES. `read_social_post_feed` restated from 0303. It returns the
-- same rows in the same order. Every rule of 0303 is still tested on every
-- candidate row, `social_post_readable` included.
--   1. Each lane is its own statement, so its plan does not depend on the
--      arguments.
--   2. Each statement states `status = 'visible'` and
--      `moderation_state = 'approved'`. `social_post_readable` already requires
--      both, so no row changes. The partial indexes `social_posts_feed_idx` and
--      `social_posts_area_feed_idx` can now serve the read in page order.
--   3. Each statement bounds `created_at` by the cursor's time, or by
--      `infinity` when there is no cursor. The 0303 cursor test already
--      implies that bound, so no row changes. The bound lets the index start at
--      the cursor. The 0303 test still decides the posts that share that time.
--   4. The page limit applies before the projection. The projection keeps one
--      row for each post and removes none, so the page is the same.
--   5. The Following lane starts from the reader's `follows` rows and reads the
--      newest posts of each followed author through `social_posts_author_feed_idx`.
--      Each author gives at most one page, and the newest page of those is the
--      answer. The block and mute tests name the author only, so they run one
--      time for each author.
--
-- No table, index, grant or signature changes. A deploy works before and after
-- this apply.

begin;

create or replace function public.read_social_post_feed(
  p_viewer_profile_id uuid,
  p_lane text,
  p_area_slug text default null,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns setof public.social_posts
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_lane not in ('discover', 'nearby', 'following')
    or p_limit < 1 or p_limit > 51
    or (p_lane = 'nearby' and p_area_slug is null)
    or ((p_before_created_at is null) <> (p_before_id is null))
  then raise exception 'invalid social feed request';
  end if;
  if p_lane = 'discover' then
    return query
    select projected.*
    from (
      select candidate.*
      from public.social_posts candidate
      where candidate.status = 'visible'
        and candidate.moderation_state = 'approved'
        and candidate.created_at <= coalesce(p_before_created_at, 'infinity')
        and public.social_post_readable(candidate, p_viewer_profile_id)
        and not public.social_interaction_blocked(p_viewer_profile_id, candidate.author_profile_id)
        and not exists (select 1 from public.social_mutes mute
          where mute.muter_profile_id = p_viewer_profile_id
            and mute.muted_profile_id = candidate.author_profile_id)
        and (p_before_created_at is null
          or (candidate.created_at, candidate.id) < (p_before_created_at, p_before_id))
        and candidate.visibility = 'public'
      order by candidate.created_at desc, candidate.id desc
      limit p_limit
    ) post
    cross join lateral jsonb_populate_record(
      null::public.social_posts,
      to_jsonb(post) || jsonb_build_object(
        'venue_id', case when public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
          then post.venue_id else null end
      ) || case when exists (
        select 1 from public.social_post_media media
        where media.id = post.photo_media_id and media.moderation_state = 'approved'
      ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
    ) projected
    order by post.created_at desc, post.id desc;
  elsif p_lane = 'nearby' then
    return query
    select projected.*
    from (
      select candidate.*
      from public.social_posts candidate
      where candidate.status = 'visible'
        and candidate.moderation_state = 'approved'
        and candidate.created_at <= coalesce(p_before_created_at, 'infinity')
        and public.social_post_readable(candidate, p_viewer_profile_id)
        and not public.social_interaction_blocked(p_viewer_profile_id, candidate.author_profile_id)
        and not exists (select 1 from public.social_mutes mute
          where mute.muter_profile_id = p_viewer_profile_id
            and mute.muted_profile_id = candidate.author_profile_id)
        and (p_before_created_at is null
          or (candidate.created_at, candidate.id) < (p_before_created_at, p_before_id))
        and candidate.visibility = 'public'
        and candidate.area_slug = p_area_slug
      order by candidate.created_at desc, candidate.id desc
      limit p_limit
    ) post
    cross join lateral jsonb_populate_record(
      null::public.social_posts,
      to_jsonb(post) || jsonb_build_object(
        'venue_id', case when public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
          then post.venue_id else null end
      ) || case when exists (
        select 1 from public.social_post_media media
        where media.id = post.photo_media_id and media.moderation_state = 'approved'
      ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
    ) projected
    order by post.created_at desc, post.id desc;
  elsif p_lane = 'following' then
    return query
    select projected.*
    from (
      select post.*
      from public.follows followed
      cross join lateral (
        select candidate.*
        from public.social_posts candidate
        where candidate.author_profile_id = followed.followee_id
          and candidate.status = 'visible'
          and candidate.moderation_state = 'approved'
          and candidate.created_at <= coalesce(p_before_created_at, 'infinity')
          and public.social_post_readable(candidate, p_viewer_profile_id)
          and (p_before_created_at is null
            or (candidate.created_at, candidate.id) < (p_before_created_at, p_before_id))
          and not candidate.author_name_hidden
          and (candidate.visibility = 'public' or (
            candidate.visibility = 'friends' and exists (select 1 from public.follows
              where follower_id = candidate.author_profile_id and followee_id = p_viewer_profile_id)
          ))
        order by candidate.created_at desc, candidate.id desc
        limit p_limit
      ) post
      where followed.follower_id = p_viewer_profile_id
        and not public.social_interaction_blocked(p_viewer_profile_id, followed.followee_id)
        and not exists (select 1 from public.social_mutes mute
          where mute.muter_profile_id = p_viewer_profile_id
            and mute.muted_profile_id = followed.followee_id)
      order by post.created_at desc, post.id desc
      limit p_limit
    ) post
    cross join lateral jsonb_populate_record(
      null::public.social_posts,
      to_jsonb(post) || jsonb_build_object(
        'venue_id', case when public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
          then post.venue_id else null end
      ) || case when exists (
        select 1 from public.social_post_media media
        where media.id = post.photo_media_id and media.moderation_state = 'approved'
      ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
    ) projected
    order by post.created_at desc, post.id desc;
  end if;
end;
$$;

commit;
