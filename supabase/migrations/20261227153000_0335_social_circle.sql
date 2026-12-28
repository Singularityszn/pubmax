-- After 0334. Include followers' public posts in Following. UNION counts mutuals once.
-- The same privacy, exact venue, moderation, mute and cursor checks apply.
-- Reverse with rollback/20261227153000_0335_social_circle_rollback.sql.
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
      from (
        select followee_id as author_id from public.follows where follower_id = p_viewer_profile_id
        union
        select follower_id as author_id from public.follows where followee_id = p_viewer_profile_id
      ) network
      cross join lateral (
        select candidate.*
        from public.social_posts candidate
        where candidate.author_profile_id = network.author_id
          and candidate.status = 'visible'
          and candidate.moderation_state = 'approved'
          and candidate.created_at <= coalesce(p_before_created_at, 'infinity')
          and public.social_post_readable(candidate, p_viewer_profile_id)
          and (p_before_created_at is null
            or (candidate.created_at, candidate.id) < (p_before_created_at, p_before_id))
          and not candidate.author_name_hidden
          and (candidate.visibility = 'public' or (
            candidate.visibility = 'friends' and exists (select 1 from public.follows
              where follower_id = p_viewer_profile_id and followee_id = candidate.author_profile_id)
            and exists (select 1 from public.follows
              where follower_id = candidate.author_profile_id and followee_id = p_viewer_profile_id)
          ))
        order by candidate.created_at desc, candidate.id desc
        limit p_limit
      ) post
      where not public.social_interaction_blocked(p_viewer_profile_id, network.author_id)
        and not exists (select 1 from public.social_mutes mute
          where mute.muter_profile_id = p_viewer_profile_id
            and mute.muted_profile_id = network.author_id)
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
