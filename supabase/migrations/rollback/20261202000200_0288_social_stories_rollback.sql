-- Removes story records, views and reports. Remove their private storage objects before rollback.
begin;
drop function public.social_stories_for_cleanup(integer);
drop function public.review_social_story(uuid, text, integer);
drop function public.social_stories_for_review();
drop function public.read_social_story_viewers(uuid, uuid);
drop function public.act_on_social_story(uuid, uuid, text);
drop function public.complete_social_story_upload(uuid, uuid, text, uuid);
drop function public.read_social_stories(uuid, uuid);
drop table public.social_story_activity;
drop table public.social_stories;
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
     or v_upload.claimed_post_id is not null or v_upload.expires_at <= now() then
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
commit;
