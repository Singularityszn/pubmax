begin;

alter table public.social_posts add column has_video boolean not null default false;
update public.social_posts p set has_video = true
  where exists (select 1 from public.social_post_videos v where v.post_id = p.id);
alter table public.social_posts drop constraint social_posts_content_check;
alter table public.social_posts add constraint social_posts_content_check
  check (body <> '' or photo_media_id is not null or has_video);
create function public.guard_social_post_video_photo_exclusive()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.has_video and new.photo_media_id is not null then
    if tg_op = 'INSERT' then
      raise exception 'Choose photos or one video.' using errcode = '23514';
    end if;
    if new.photo_media_id is distinct from old.photo_media_id or not old.has_video then
      raise exception 'Choose photos or one video.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger social_posts_video_photo_exclusive
  before insert or update of has_video, photo_media_id on public.social_posts
  for each row execute function public.guard_social_post_video_photo_exclusive();

create function public.mark_social_post_video_attachment()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.post_id = old.post_id then return new; end if;
  update public.social_posts set has_video = true
    where id = new.post_id and photo_media_id is null;
  if not found then raise exception 'Choose photos or one video.' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger social_post_videos_mark_attachment
  before insert or update of post_id on public.social_post_videos
  for each row execute function public.mark_social_post_video_attachment();

create function public.guard_social_video_extra_photo()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.post_id = old.post_id and new.media_id = old.media_id then return new; end if;
  perform 1 from public.social_posts where id = new.post_id and not has_video for update;
  if not found then raise exception 'Choose photos or one video.' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger social_post_extra_photos_video_guard
  before insert or update of post_id, media_id on public.social_post_extra_photos
  for each row execute function public.guard_social_video_extra_photo();

revoke all on function public.guard_social_post_video_photo_exclusive(),
  public.mark_social_post_video_attachment(), public.guard_social_video_extra_photo()
  from public, anon, authenticated;
alter table public.social_video_uploads add column source_cleanup_due boolean not null default false;

create function public.create_social_short_video_post(
  p_author_profile_id uuid, p_author_handle text, p_kind text, p_visibility text, p_body text,
  p_area_slug text, p_venue_id text, p_hashtags text[], p_comment_policy text, p_name_hidden boolean,
  p_idempotency_key text, p_request_digest text, p_upload_id uuid, p_source_bytes bigint,
  p_clip_bytes bigint, p_duration_seconds numeric
)
returns setof public.social_posts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.social_post_create_requests;
  v_post public.social_posts;
  v_upload public.social_video_uploads;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
    or p_request_digest is null or p_request_digest !~ '^[0-9a-f]{64}$'
  then raise exception 'invalid idempotency request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_author_profile_id::text || ':' || p_idempotency_key, 0));
  select * into v_request from public.social_post_create_requests
    where author_profile_id = p_author_profile_id and idempotency_key = p_idempotency_key;
  if found then
    if v_request.request_digest <> p_request_digest or not exists (
      select 1 from public.social_post_videos
      where post_id = v_request.post_id and upload_id = p_upload_id
        and object_key = 'social-video/' || p_upload_id || '/clip.mp4'
    ) then raise exception 'idempotency conflict'; end if;
    return query select * from public.social_posts where id = v_request.post_id;
    return;
  end if;

  if p_source_bytes is null or p_source_bytes not between 1 and 45000000
    or p_clip_bytes is null or p_clip_bytes not between 1 and 45000000
    or p_duration_seconds is null or p_duration_seconds not between 0.01 and 60
  then raise exception 'invalid Social video limits'; end if;
  select * into v_upload from public.social_video_uploads where id = p_upload_id for update;
  if not found or v_upload.owner_profile_id <> p_author_profile_id
    or v_upload.claimed_post_id is not null or v_upload.expires_at <= now()
  then raise exception 'Social video upload not found'; end if;
  if v_upload.content_type not in ('video/mp4', 'video/quicktime') then
    raise exception 'invalid Social video type';
  end if;

  insert into public.social_posts (
    author_profile_id, author_handle, kind, visibility, body, area_slug, venue_id, hashtags,
    comment_policy, author_name_hidden, has_video, feature_status
  ) values (
    p_author_profile_id, p_author_handle, p_kind, p_visibility, p_body, p_area_slug, p_venue_id,
    coalesce(p_hashtags, '{}'), p_comment_policy, p_name_hidden, true,
    case when p_kind = 'feature_request' then 'submitted' else null end
  ) returning * into v_post;
  perform public.attach_social_post_video(
    v_post.id, p_author_profile_id, p_upload_id, p_source_bytes, p_duration_seconds
  );
  update public.social_post_videos
    set object_key = 'social-video/' || p_upload_id || '/clip.mp4',
      content_type = 'video/mp4', byte_size = p_clip_bytes
    where post_id = v_post.id;
  update public.social_video_uploads set source_cleanup_due = true where id = p_upload_id;
  insert into public.social_post_create_requests (author_profile_id, idempotency_key, request_digest, post_id)
    values (p_author_profile_id, p_idempotency_key, p_request_digest, v_post.id);
  return next v_post;
end;
$$;

revoke all on function public.create_social_short_video_post(
  uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric
) from public, anon, authenticated;
grant execute on function public.create_social_short_video_post(
  uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric
) to service_role;

commit;
