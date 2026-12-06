begin;

create index social_posts_exact_venue_feed_idx
  on public.social_posts (venue_id, created_at desc, id desc)
  where venue_id is not null;

create function public.read_social_venue_posts(
  p_viewer_profile_id uuid, p_venue_id text, p_limit integer
)
returns setof public.social_posts
language sql
stable
security definer
set search_path = public
as $$
  select post.*
  from public.social_posts post
  where p_viewer_profile_id is not null
    and post.venue_id = p_venue_id
    and public.social_post_readable(post, p_viewer_profile_id)
    and public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
    and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id)
    and not exists (
      select 1 from public.social_mutes mute
      where mute.muter_profile_id = p_viewer_profile_id
        and mute.muted_profile_id = post.author_profile_id
    )
    and (
      exists (
        select 1 from public.social_post_media photo
        where photo.id = post.photo_media_id
          and photo.attachment_state = 'active'
          and photo.moderation_state = 'approved'
      )
      or exists (
        select 1 from public.social_post_videos video
        where video.post_id = post.id and video.review_state = 'approved'
      )
    )
  order by post.created_at desc, post.id desc
  limit least(greatest(coalesce(p_limit, 12), 1), 24);
$$;

revoke all on function public.read_social_venue_posts(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.read_social_venue_posts(uuid,text,integer) to service_role;

commit;
