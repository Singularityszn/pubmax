-- Previously published content and illegal-content report decisions remain. Restore the hashtag bound on new writes.
begin;
drop index if exists public.profile_cover_illegal_evidence_decided_by_idx;

create or replace function public.guard_social_post_tag_proposal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.social_posts post
    where post.id = new.post_id
      and post.photo_media_id = new.media_id
      and post.author_profile_id = new.author_profile_id
  ) or public.social_interaction_blocked(new.author_profile_id, new.target_profile_id)
  then raise exception 'invalid Social tag';
  end if;
  return new;
end;
$$;


drop trigger if exists preserve_cover_report_reason on public.profile_cover_photos;
drop trigger if exists preserve_cover_report_reason on public.profiles;
drop function if exists pubmax_private.preserve_cover_report_reason();

drop function if exists public.reorder_profile_cover_photos(uuid, jsonb);

alter table public.social_posts alter column moderation_state set default 'pending';
alter table public.social_post_media alter column moderation_state set default 'pending';
alter table public.social_post_extra_photos alter column moderation_state set default 'pending';
alter table public.social_comments alter column moderation_state set default 'pending';
alter table public.social_quotes alter column moderation_state set default 'pending';
alter table public.social_post_videos alter column review_state set default 'held';
create trigger social_posts_queue_moderation_insert
  after insert on public.social_posts
  for each row execute function public.queue_social_post_moderation();
create trigger social_posts_queue_moderation_update
  after update of revision on public.social_posts
  for each row when (old.revision is distinct from new.revision)
  execute function public.queue_social_post_moderation();

create or replace function public.attach_social_post_extra_photo(
  p_post_id uuid, p_owner_profile_id uuid, p_media_id uuid, p_position integer,
  p_sha256 text, p_width integer, p_height integer, p_byte_size integer, p_alt_text text
)
returns table(media_id uuid, object_key text, moderation_state text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts%rowtype;
begin
  select * into v_post from public.social_posts where id = p_post_id for update;
  if not found or v_post.author_profile_id <> p_owner_profile_id or v_post.status = 'removed' then
    raise exception 'Social extra photo post not found';
  end if;
  if v_post.photo_media_id is null then
    raise exception 'Social extra photo needs a first photo';
  end if;
  if p_position is null or p_position < 2 or p_position > 4 then
    raise exception 'invalid Social extra photo position';
  end if;
  return query
    insert into public.social_post_extra_photos as photo
      (media_id, post_id, owner_profile_id, position, object_key, sha256, width, height, byte_size, alt_text)
    values
      (p_media_id, p_post_id, p_owner_profile_id, p_position,
       'social-extra/' || p_media_id::text || '/image.jpg',
       p_sha256, p_width, p_height, p_byte_size, p_alt_text)
    returning photo.media_id, photo.object_key, photo.moderation_state;
end;
$$;

create or replace function public.create_social_post(
  p_author_profile_id uuid,
  p_author_handle text,
  p_kind text,
  p_visibility text,
  p_body text,
  p_area_slug text,
  p_venue_id text,
  p_hashtags text[],
  p_comment_policy text,
  p_media_id uuid,
  p_object_key text,
  p_sha256 text,
  p_width integer,
  p_height integer,
  p_byte_size integer,
  p_photo_alt_text text,
  p_tag_handles text[]
)
returns setof public.social_posts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts;
  v_target record;
  v_upload public.social_post_media_uploads;
  v_tag_count integer;
begin
  if (p_media_id is null) <> (p_object_key is null)
    or (p_media_id is null and (p_sha256 is not null or p_width is not null or p_height is not null
      or p_byte_size is not null or p_photo_alt_text is not null or cardinality(coalesce(p_tag_handles, '{}')) > 0))
    or (p_media_id is not null and (p_sha256 is null or p_width is null or p_height is null
      or p_byte_size is null or p_photo_alt_text is null))
  then raise exception 'invalid Social photo';
  end if;
  if cardinality(coalesce(p_tag_handles, '{}')) > 10 then raise exception 'invalid Social tags'; end if;
  if cardinality(coalesce(p_hashtags, '{}')) > 10 then
    raise exception 'invalid Social hashtags' using errcode = 'check_violation';
  end if;
  if p_media_id is not null then
    select * into v_upload from public.social_post_media_uploads upload
      where upload.media_id=p_media_id and upload.owner_profile_id=p_author_profile_id
        and upload.object_key=p_object_key and upload.sha256=p_sha256 and upload.width=p_width
        and upload.height=p_height and upload.byte_size=p_byte_size and upload.state='staged'
      for update;
    if v_upload.media_id is null then raise exception 'invalid Social photo reservation'; end if;
    insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size)
    values (p_media_id,v_upload.generation,p_author_profile_id,p_object_key,p_sha256,p_width,p_height,p_byte_size);
    delete from public.social_post_media_uploads where media_id=p_media_id;
  end if;
  insert into public.social_posts(
    author_profile_id,author_handle,kind,visibility,body,area_slug,venue_id,hashtags,
    comment_policy,photo_media_id,photo_alt_text,feature_status
  ) values (
    p_author_profile_id,p_author_handle,p_kind,p_visibility,p_body,p_area_slug,p_venue_id,
    coalesce(p_hashtags,'{}'),p_comment_policy,p_media_id,p_photo_alt_text,
    case when p_kind='feature_request' then 'submitted' else null end
  ) returning * into v_post;
  if cardinality(coalesce(p_tag_handles, '{}')) > 0 then
    select count(distinct profile.id)::integer into v_tag_count
    from public.profiles profile
    where lower(profile.handle) = any(p_tag_handles)
      and profile.id <> p_author_profile_id
      and not public.social_interaction_blocked(p_author_profile_id, profile.id);
    if v_tag_count <> cardinality(p_tag_handles)
      or exists (select 1 from unnest(p_tag_handles) handle where handle !~ '^[a-z0-9_]{1,30}$')
    then raise exception 'invalid Social tags';
    end if;
    for v_target in select profile.id, profile.handle from public.profiles profile
      where lower(profile.handle) = any(p_tag_handles)
    loop
      insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id)
      values (v_post.id,p_media_id,p_author_profile_id,v_target.id);
    end loop;
    for v_target in select proposal.id, proposal.target_profile_id
      from public.social_post_tag_proposals proposal where proposal.post_id=v_post.id
    loop
      insert into public.social_post_tag_events(proposal_id,actor_profile_id,action)
      values (v_target.id,p_author_profile_id,'propose');
      insert into public.social_notifications(recipient_profile_id,actor_profile_id,kind,source_post_id,source_content_id)
      values (v_target.target_profile_id,p_author_profile_id,'tag_proposal',v_post.id,v_target.id)
      on conflict do nothing;
    end loop;
  end if;
  return next v_post;
end;
$$;

create or replace function public.read_social_venue_posts(
  p_viewer_profile_id uuid, p_venue_id text, p_limit integer
)
returns setof public.social_posts
language sql
stable
security definer
set search_path = public
as $$
  select projected.*
  from public.social_posts post
  cross join lateral jsonb_populate_record(
    null::public.social_posts,
    to_jsonb(post) || case when post.author_profile_id = p_viewer_profile_id or exists (
      select 1 from public.social_post_media media
      where media.id = post.photo_media_id and media.moderation_state = 'approved'
    ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
  ) projected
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


create or replace function public.edit_social_post(
  p_post_id uuid,
  p_author_profile_id uuid,
  p_expected_mutation_version integer,
  p_kind text,
  p_visibility text,
  p_body text,
  p_area_slug text,
  p_venue_id text,
  p_hashtags text[],
  p_comment_policy text,
  p_photo_media_id uuid,
  p_photo_alt_text text,
  p_content_changed boolean
)
returns setof public.social_posts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.social_posts;
  v_new public.social_posts;
  v_fields text[] := '{}';
  v_moderation_changed boolean;
  v_retention_expires_at timestamptz;
begin
  select * into v_old from public.social_posts post
  where post.id=p_post_id and post.author_profile_id=p_author_profile_id
    and post.status='visible' and post.mutation_version=p_expected_mutation_version
  for update;
  if v_old.id is null then return; end if;
  if v_old.kind is distinct from p_kind then v_fields := array_append(v_fields,'kind'); end if;
  if v_old.visibility is distinct from p_visibility then v_fields := array_append(v_fields,'visibility'); end if;
  if v_old.body is distinct from p_body then v_fields := array_append(v_fields,'body'); end if;
  if v_old.area_slug is distinct from p_area_slug then v_fields := array_append(v_fields,'area'); end if;
  if v_old.venue_id is distinct from p_venue_id then v_fields := array_append(v_fields,'venue'); end if;
  if v_old.hashtags is distinct from p_hashtags then v_fields := array_append(v_fields,'hashtags'); end if;
  if v_old.comment_policy is distinct from p_comment_policy then v_fields := array_append(v_fields,'commentPolicy'); end if;
  if v_old.photo_media_id is distinct from p_photo_media_id then v_fields := array_append(v_fields,'photo'); end if;
  if v_old.photo_alt_text is distinct from p_photo_alt_text then v_fields := array_append(v_fields,'photoAltText'); end if;
  if cardinality(v_fields)=0 then return next v_old; return; end if;
  if v_old.hashtags is distinct from p_hashtags and cardinality(p_hashtags) > 10 then
    raise exception 'invalid Social hashtags' using errcode = 'check_violation';
  end if;
  v_moderation_changed := v_old.kind is distinct from p_kind
    or v_old.body is distinct from p_body
    or v_old.hashtags is distinct from p_hashtags
    or v_old.photo_media_id is distinct from p_photo_media_id
    or v_old.photo_alt_text is distinct from p_photo_alt_text;
  update public.social_posts post set
    kind=p_kind, visibility=p_visibility, body=p_body, area_slug=p_area_slug,
    venue_id=p_venue_id, hashtags=p_hashtags, comment_policy=p_comment_policy,
    photo_media_id=p_photo_media_id, photo_alt_text=p_photo_alt_text,
    feature_status=case when p_kind='feature_request' then coalesce(post.feature_status,'submitted') else null end,
    feature_staff_response=case when p_kind='feature_request' then post.feature_staff_response else null end,
    revision=post.revision + case when p_content_changed then 1 else 0 end,
    mutation_version=post.mutation_version + 1,
    edited_at=case when p_content_changed then now() else post.edited_at end,
    moderation_state=case when v_moderation_changed then 'pending' else post.moderation_state end,
    moderated_at=case when v_moderation_changed then null else post.moderated_at end,
    updated_at=now()
  where post.id=v_old.id returning * into v_new;
  insert into public.social_post_edit_audit(
    post_id,actor_profile_id,from_mutation_version,to_mutation_version,changed_fields,previous_digest,next_digest
  ) values (
    v_new.id,p_author_profile_id,v_old.mutation_version,v_new.mutation_version,v_fields,
    public.social_post_digest(v_old),public.social_post_digest(v_new)
  );
  if v_old.visibility is distinct from v_new.visibility
    and v_old.photo_media_id is not distinct from v_new.photo_media_id
  then
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action)
    select id,p_author_profile_id,'audience_change' from public.social_post_tag_proposals
    where post_id=v_new.id and media_id=v_new.photo_media_id and state='approved';
    update public.social_post_tag_proposals set state='proposed',decided_at=null,
      audience_visibility=null,audience_revision=null,audience_shown_at=null
    where post_id=v_new.id and media_id=v_new.photo_media_id and state='approved';
  end if;
  if v_old.photo_media_id is distinct from v_new.photo_media_id then
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action)
    select id,p_author_profile_id,'cancel' from public.social_post_tag_proposals
    where post_id=v_new.id and media_id=v_old.photo_media_id and state in ('proposed','approved');
    update public.social_post_tag_proposals set state='cancelled',decided_at=now()
    where post_id=v_new.id and media_id=v_old.photo_media_id and state in ('proposed','approved');
    v_retention_expires_at := now()+interval '30 days';
    update public.social_post_media set attachment_state='detached',retention_expires_at=v_retention_expires_at,
      cleanup_token=null,cleanup_lease_until=null,updated_at=now()
    where id=v_old.photo_media_id;
    if v_old.photo_media_id is not null then
      insert into public.social_post_media_lifecycle_events(
        media_id,post_id,actor_profile_id,action,retention_expires_at
      ) values (v_old.photo_media_id,v_new.id,p_author_profile_id,'detached',v_retention_expires_at);
    end if;
  end if;
  return next v_new;
end;
$$;

create or replace function public.edit_social_post_with_media(
  p_post_id uuid, p_author_profile_id uuid, p_expected_mutation_version integer,
  p_kind text, p_visibility text, p_body text, p_area_slug text, p_venue_id text,
  p_hashtags text[], p_comment_policy text, p_photo_media_id uuid, p_photo_alt_text text,
  p_content_changed boolean, p_object_key text, p_sha256 text, p_width integer,
  p_height integer, p_byte_size integer, p_tag_handles text[]
)
returns setof public.social_posts language plpgsql security definer set search_path=public as $$
declare v_post public.social_posts; v_target record; v_upload public.social_post_media_uploads;
begin
  if p_photo_media_id is null or p_object_key is null or p_sha256 is null
    or p_width is null or p_height is null or p_byte_size is null or p_photo_alt_text is null
    or cardinality(coalesce(p_tag_handles,'{}')) > 10 then raise exception 'invalid Social photo edit'; end if;
  select * into v_upload from public.social_post_media_uploads upload
    where upload.media_id=p_photo_media_id and upload.owner_profile_id=p_author_profile_id
      and upload.object_key=p_object_key and upload.sha256=p_sha256 and upload.width=p_width
      and upload.height=p_height and upload.byte_size=p_byte_size and upload.state='staged'
    for update;
  if v_upload.media_id is null then raise exception 'invalid Social photo reservation'; end if;
  insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size)
  values(p_photo_media_id,v_upload.generation,p_author_profile_id,p_object_key,p_sha256,p_width,p_height,p_byte_size);
  delete from public.social_post_media_uploads where media_id=p_photo_media_id;
  select * into v_post from public.edit_social_post(p_post_id,p_author_profile_id,p_expected_mutation_version,
    p_kind,p_visibility,p_body,p_area_slug,p_venue_id,p_hashtags,p_comment_policy,
    p_photo_media_id,p_photo_alt_text,p_content_changed);
  if v_post.id is null then raise exception 'edit conflict'; end if;
  for v_target in select profile.id from public.profiles profile
    where lower(profile.handle)=any(coalesce(p_tag_handles,'{}')) and profile.id<>p_author_profile_id
      and not public.social_interaction_blocked(p_author_profile_id,profile.id)
  loop
    insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id)
    values(v_post.id,p_photo_media_id,p_author_profile_id,v_target.id) returning id,target_profile_id into v_target;
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action) values(v_target.id,p_author_profile_id,'propose');
    insert into public.social_notifications(recipient_profile_id,actor_profile_id,kind,source_post_id,source_content_id)
    values(v_target.target_profile_id,p_author_profile_id,'tag_proposal',v_post.id,v_target.id) on conflict do nothing;
  end loop;
  if (select count(*) from public.social_post_tag_proposals where post_id=v_post.id and media_id=p_photo_media_id)
      <> cardinality(coalesce(p_tag_handles,'{}')) then raise exception 'invalid Social tags'; end if;
  return next v_post;
end; $$;

create or replace function public.create_social_comment(
  p_actor uuid,
  p_post_id uuid,
  p_author_handle text,
  p_body text,
  p_idempotency_key_hash text,
  p_payload_digest text
)
returns setof public.social_comments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts;
  v_row public.social_comments;
begin
  perform public._lock_live_author(p_actor);
  select * into v_post from public.social_posts where id = p_post_id for update;
  if v_post.id is null
    or not public.social_post_readable(v_post, p_actor)
    or public.social_interaction_blocked(p_actor, v_post.author_profile_id)
  then raise exception 'post not found'; end if;
  if v_post.comment_policy = 'locked'
    or (v_post.comment_policy = 'friends' and p_actor <> v_post.author_profile_id and not (
      exists(select 1 from public.follows where follower_id = p_actor and followee_id = v_post.author_profile_id)
      and exists(select 1 from public.follows where follower_id = v_post.author_profile_id and followee_id = p_actor)
    ))
  then raise exception 'comments not allowed'; end if;

  insert into public.social_comments(post_id, author_profile_id, author_handle, body, idempotency_key_hash, payload_digest)
  values (p_post_id, p_actor, p_author_handle, p_body, p_idempotency_key_hash, p_payload_digest)
  on conflict (author_profile_id, idempotency_key_hash) do nothing returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.social_comments where author_profile_id = p_actor and idempotency_key_hash = p_idempotency_key_hash;
    if v_row.payload_digest <> p_payload_digest then raise exception 'idempotency conflict'; end if;
  else
    insert into public.social_interaction_moderation_jobs(content_kind, content_id, moderation_claim)
    values ('comment', v_row.id, v_row.body);
  end if;
  return next v_row;
end;
$$;

create or replace function public.create_social_quote(
  p_actor uuid,
  p_post_id uuid,
  p_author_handle text,
  p_body text,
  p_visibility text,
  p_idempotency_key_hash text,
  p_payload_digest text
)
returns setof public.social_quotes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts;
  v_row public.social_quotes;
begin
  perform public._lock_live_author(p_actor);
  select * into v_post from public.social_posts where id = p_post_id for share;
  if v_post.id is null
    or not public.social_post_readable(v_post, p_actor)
    or public.social_interaction_blocked(p_actor, v_post.author_profile_id)
  then raise exception 'post not found'; end if;
  if p_visibility not in ('public', 'friends', 'private') then raise exception 'invalid quote'; end if;
  insert into public.social_quotes(source_post_id, author_profile_id, author_handle, body, visibility, idempotency_key_hash, payload_digest)
  values (p_post_id, p_actor, p_author_handle, p_body, p_visibility, p_idempotency_key_hash, p_payload_digest)
  on conflict (author_profile_id, idempotency_key_hash) do nothing returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.social_quotes where author_profile_id = p_actor and idempotency_key_hash = p_idempotency_key_hash;
    if v_row.payload_digest <> p_payload_digest then raise exception 'idempotency conflict'; end if;
  else
    insert into public.social_interaction_moderation_jobs(content_kind, content_id, moderation_claim)
    values ('quote', v_row.id, v_row.body);
  end if;
  return next v_row;
end;
$$;

drop function public.remove_reported_social_content_admin(uuid,uuid,text);

drop function public.create_social_short_video_post(uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric,text,text[]);

create or replace function public.create_social_short_video_post(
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

create or replace function public.complete_social_story_upload(p_author uuid, p_story uuid, p_state text, p_upload uuid default null)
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

create or replace function public.social_stories_for_review()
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

drop function if exists public.review_social_story(uuid, text, integer, text);

drop function if exists public.moderate_profile_cover_photo_across_stores(text, uuid, text, text);

-- Keep the evidence table on rollback so decisions and object keys remain available.
drop function if exists public.remove_reported_profile_cover(text, uuid, text, uuid);

drop function if exists public.detach_profile_covers_for_purge(uuid);

drop function if exists public.replace_profile_cover_for_owner(uuid, uuid, uuid, text);

drop function if exists public.remove_profile_cover_for_owner(uuid, uuid);

drop function if exists public.mirror_profile_cover_if_approved(text, uuid, text);

create or replace function public.moderate_profile_cover_across_stores(
  p_handle text,
  p_state text,
  p_note text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile_id uuid;
  stamped_at timestamptz := now();
begin
  if p_state is null or p_state not in ('approved', 'hidden') then return false; end if;

  select id into v_profile_id
    from public.profiles
   where handle = lower(btrim(p_handle))
     and cover_object_key is not null
     and cover_generation is not null
     and cover_moderation_state in ('approved', 'hidden')
   for update;
  if v_profile_id is null then return false; end if;

  update public.profiles
     set cover_moderation_state = p_state,
         cover_moderated_at = stamped_at,
         cover_moderator_note = coalesce(nullif(btrim(p_note), ''), cover_moderator_note),
         updated_at = stamped_at
   where id = v_profile_id;

  update public.profile_cover_photos
     set moderation_state = p_state,
         moderated_at = stamped_at,
         moderator_note = coalesce(nullif(btrim(p_note), ''), moderator_note)
   where profile_id = v_profile_id;
  return true;
end;
$$;

create or replace function public.moderate_social_interaction(p_actor uuid, p_kind text, p_content_id uuid, p_action text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_staff public.private_social_staff_roles;
begin
  select * into v_staff from public.private_social_staff_roles where profile_id = p_actor and active and revoked_at is null and role = 'moderator';
  if v_staff.id is null then raise exception 'staff required'; end if;
  if p_action not in ('hide', 'restore') then raise exception 'invalid moderation action'; end if;
  if not exists (
    select 1 from public.social_content_reports report
    where report.content_kind = p_kind and report.content_id = p_content_id
      and report.state in ('queued', 'reviewing')
  ) then raise exception 'queued report required'; end if;
  if p_kind = 'comment' then
    update public.social_comments set status = case when p_action = 'hide' then 'hidden' else 'visible' end, updated_at = now() where id = p_content_id and status <> 'removed';
  elsif p_kind = 'quote' then
    update public.social_quotes set status = case when p_action = 'hide' then 'hidden' else 'visible' end, updated_at = now() where id = p_content_id and status <> 'removed';
  else raise exception 'invalid moderation kind'; end if;
  if not found then raise exception 'content not found'; end if;
  insert into public.social_moderation_actions(staff_role_id, content_kind, content_id, action)
  values (v_staff.id, p_kind, p_content_id, p_action);
  return true;
end;
$$;

create or replace function public.review_social_story(p_story uuid, p_decision text, p_expected_revision integer)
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

create or replace function public.read_reported_content_evidence_admin(p_staff_role_id uuid, p_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.private_social_staff_roles;
  v_report public.social_content_reports;
  v_post public.social_posts;
  v_media jsonb := '[]'::jsonb;
  v_body text;
begin
  select * into v_staff from public.private_social_staff_roles
  where id = p_staff_role_id and active and revoked_at is null and role = 'moderator';
  if v_staff.id is null then raise exception 'staff required'; end if;
  select * into v_report from public.social_content_reports
  where id = p_report_id and content_kind in ('post', 'comment', 'quote') and state in ('queued', 'reviewing')
  for share;
  if v_report.id is null then return null; end if;
  if v_report.content_kind = 'post' then
    select * into v_post from public.social_posts where id = v_report.content_id for share;
    if v_post.id is null then return null; end if;
    select coalesce(jsonb_agg(item.evidence order by item.position), '[]'::jsonb) into v_media
    from (
      select 1 as position, jsonb_build_object('kind', 'photo', 'objectKey', media.object_key) as evidence
      from public.social_post_media media
      where media.id = v_post.photo_media_id and media.owner_profile_id = v_post.author_profile_id
        and media.attachment_state = 'active'
      union all
      select photo.position, jsonb_build_object('kind', 'photo', 'objectKey', photo.object_key)
      from public.social_post_extra_photos photo
      where photo.post_id = v_post.id and photo.owner_profile_id = v_post.author_profile_id
      union all
      select 5, jsonb_build_object('kind', 'video', 'objectKey', video.object_key)
      from public.social_post_videos video
      join public.social_video_uploads upload on upload.id = video.upload_id
        and upload.claimed_post_id = v_post.id
        and (upload.object_key = video.object_key or video.object_key = 'social-video/' || upload.id || '/clip.mp4'
          or video.object_key ~ ('^social-video/' || upload.id::text || '/[0-9a-f-]{36}/clip[.]mp4$')
          or video.object_key ~ ('^social-video/' || upload.owner_profile_id::text || '/videos/' || upload.id::text || '/[0-9a-f-]{36}/clip[.]mp4$'))
      where video.post_id = v_post.id and video.author_profile_id = v_post.author_profile_id
    ) item;
    v_body := v_post.body;
  elsif v_report.content_kind = 'comment' then
    select body into v_body from public.social_comments where id = v_report.content_id for share;
  else
    select body into v_body from public.social_quotes where id = v_report.content_id for share;
  end if;
  if v_body is null then return null; end if;
  insert into public.social_report_evidence_audit(report_id, content_kind, content_id, staff_role_id, staff_display_name)
  values (v_report.id, v_report.content_kind, v_report.content_id, v_staff.id, v_staff.display_name);
  return jsonb_build_object('reportId', v_report.id, 'kind', v_report.content_kind,
    'contentId', v_report.content_id, 'body', v_body, 'media', v_media);
end;
$$;

create or replace function public.read_social_post(p_post_id uuid, p_viewer_profile_id uuid)
returns setof public.social_posts
language sql
stable
security definer
set search_path = public
as $$
  select projected.*
  from public.social_posts post
  cross join lateral jsonb_populate_record(
    null::public.social_posts,
    to_jsonb(post) || jsonb_build_object(
      'venue_id', case when public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
        then post.venue_id else null end
    ) || case when post.author_profile_id = p_viewer_profile_id or exists (
      select 1 from public.social_post_media media
      where media.id = post.photo_media_id and media.moderation_state = 'approved'
    ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
  ) projected
  where post.id = p_post_id
    and public.social_post_readable(post, p_viewer_profile_id)
    and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id);
$$;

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
  return query
  select projected.*
  from public.social_posts post
  cross join lateral jsonb_populate_record(
    null::public.social_posts,
    to_jsonb(post) || jsonb_build_object(
      'venue_id', case when public.social_post_exact_venue_allowed(post, p_viewer_profile_id)
        then post.venue_id else null end
    ) || case when post.author_profile_id = p_viewer_profile_id or exists (
      select 1 from public.social_post_media media
      where media.id = post.photo_media_id and media.moderation_state = 'approved'
    ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
  ) projected
  where public.social_post_readable(post, p_viewer_profile_id)
    and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id)
    and not exists (select 1 from public.social_mutes mute
      where mute.muter_profile_id = p_viewer_profile_id
        and mute.muted_profile_id = post.author_profile_id)
    and (p_before_created_at is null or (post.created_at, post.id) < (p_before_created_at, p_before_id))
    and case p_lane
      when 'discover' then post.visibility = 'public'
      when 'nearby' then post.visibility = 'public' and post.area_slug = p_area_slug
      when 'following' then not post.author_name_hidden and exists (select 1 from public.follows
        where follower_id = p_viewer_profile_id and followee_id = post.author_profile_id)
        and (post.visibility = 'public' or (
          post.visibility = 'friends' and exists (select 1 from public.follows
            where follower_id = post.author_profile_id and followee_id = p_viewer_profile_id)
        ))
      else false
    end
  order by post.created_at desc, post.id desc
  limit p_limit;
end;
$$;

drop function if exists public.edit_social_post_with_tags(uuid,uuid,integer,text,text,text,text,text,text[],text,uuid,text,boolean,text[]);

create or replace function public.read_social_post_tags(p_viewer uuid,p_post_id uuid)
returns table(proposal_id uuid,handle text)
language sql
stable
security definer
set search_path = public
as $$
  select proposal.id,profile.handle from public.social_post_tag_proposals proposal
  join public.social_posts post on post.id=proposal.post_id
  join public.profiles profile on profile.id=proposal.target_profile_id
  where proposal.post_id=p_post_id and proposal.state='approved'
    and post.photo_media_id=proposal.media_id
    and proposal.audience_visibility=post.visibility
    and public.social_post_readable(post,p_viewer)
    and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
    and not public.social_interaction_blocked(p_viewer,proposal.target_profile_id)
    and not public.social_interaction_blocked(post.author_profile_id,proposal.target_profile_id);
$$;

create or replace function public.read_social_post_tags_many(p_viewer uuid,p_post_ids uuid[])
returns table(post_id uuid,proposal_id uuid,handle text)
language sql
stable
security definer
set search_path = public
as $$
  select proposal.post_id,proposal.id,profile.handle
  from public.social_post_tag_proposals proposal
  join public.social_posts post on post.id=proposal.post_id
  join public.profiles profile on profile.id=proposal.target_profile_id
  where proposal.post_id=any(p_post_ids) and proposal.state='approved'
    and post.photo_media_id=proposal.media_id
    and proposal.audience_visibility=post.visibility
    and public.social_post_readable(post,p_viewer)
    and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
    and not public.social_interaction_blocked(p_viewer,proposal.target_profile_id)
    and not public.social_interaction_blocked(post.author_profile_id,proposal.target_profile_id);
$$;


alter table public.social_posts drop constraint social_posts_hidden_name_shape;
alter table public.social_posts add constraint social_posts_hidden_name_shape
  check (not author_name_hidden or (visibility = 'public' and venue_id is null)) not valid;

create or replace function public.create_social_post_hidden_name(
  p_author_profile_id uuid,p_author_handle text,p_kind text,p_visibility text,p_body text,
  p_area_slug text,p_venue_id text,p_hashtags text[],p_comment_policy text,p_media_id uuid,
  p_object_key text,p_sha256 text,p_width integer,p_height integer,p_byte_size integer,
  p_photo_alt_text text,p_tag_handles text[],p_idempotency_key text,p_request_digest text
)
returns setof public.social_posts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.social_posts;
begin
  if coalesce(cardinality(p_tag_handles), 0) > 0 then
    raise exception 'hidden name post cannot tag people';
  end if;
  if p_visibility <> 'public' or p_venue_id is not null then
    raise exception 'hidden name post must be public and name no venue';
  end if;
  select * into v_post from public.create_social_post_idempotent(
    p_author_profile_id,p_author_handle,p_kind,p_visibility,p_body,
    p_area_slug,p_venue_id,p_hashtags,p_comment_policy,p_media_id,
    p_object_key,p_sha256,p_width,p_height,p_byte_size,
    p_photo_alt_text,p_tag_handles,p_idempotency_key,p_request_digest);
  if v_post.id is null then raise exception 'social post was not created'; end if;
  update public.social_posts set author_name_hidden = true
    where id = v_post.id
    returning * into v_post;
  return next v_post;
end;
$$;


create or replace function public.read_social_post_extra_photo_object(p_viewer_profile_id uuid, p_media_id uuid)
returns table(object_key text)
language sql
stable
security definer
set search_path = public
as $$
  select photo.object_key
  from public.social_post_extra_photos photo
  join public.social_posts post on post.id = photo.post_id
  where photo.media_id = p_media_id
    and post.status <> 'removed'
    and (
      photo.owner_profile_id = p_viewer_profile_id
      or (
        photo.moderation_state = 'approved'
        and public.social_post_readable(post, p_viewer_profile_id)
        and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id)
      )
    );
$$;

create or replace function public.read_social_report_queue_admin(p_staff_role_id uuid, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_staff public.private_social_staff_roles;
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then raise exception 'invalid queue size'; end if;
  select * into v_staff from public.private_social_staff_roles
  where id = p_staff_role_id and active and revoked_at is null and role = 'moderator';
  if v_staff.id is null then raise exception 'staff required'; end if;
  return coalesce((
    select jsonb_agg(item.row_obj order by item.urgent desc, item.created_at, item.id)
    from (
      select
        report.id,
        report.created_at,
        report.reason in ('threat', 'doxxing') as urgent,
        jsonb_build_object(
          'reportId', report.id,
          'kind', report.content_kind,
          'contentId', report.content_id,
          'reason', report.reason,
          'state', report.state,
          'createdAt', to_char(report.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'reporterHandle', reporter.handle,
          'targetProfileId', target.profile_id,
          'targetHandle', target_profile.handle,
          'targetAccountState', target_account.ownership_state,
          'excerpt', target.excerpt
        ) as row_obj
      from public.social_content_reports report
      join public.profiles reporter on reporter.id = report.reporter_profile_id
      left join lateral (
        select post.author_profile_id as profile_id, left(post.body, 280) as excerpt
        from public.social_posts post
        where report.content_kind = 'post' and post.id = report.content_id
        union all
        select comment.author_profile_id, left(comment.body, 280)
        from public.social_comments comment
        where report.content_kind = 'comment' and comment.id = report.content_id
        union all
        select quote.author_profile_id, left(quote.body, 280)
        from public.social_quotes quote
        where report.content_kind = 'quote' and quote.id = report.content_id
        union all
        select profile.id, null::text
        from public.profiles profile
        where report.content_kind = 'profile' and profile.id = report.content_id
        limit 1
      ) target on true
      left join public.profiles target_profile on target_profile.id = target.profile_id
      left join public.private_social_accounts target_account on target_account.profile_id = target.profile_id
      where report.state in ('queued', 'reviewing')
      order by report.reason in ('threat', 'doxxing') desc, report.created_at, report.id
      limit p_limit
    ) item
  ), '[]'::jsonb);
end;
$$;

commit;
