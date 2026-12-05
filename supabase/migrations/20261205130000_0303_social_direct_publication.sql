begin;

create function public.reorder_profile_cover_photos(p_profile_id uuid, p_positions jsonb)
returns void language sql security definer set search_path = '' as $$
  update public.profile_cover_photos as photo
     set position = requested.position
    from pg_catalog.jsonb_to_recordset(p_positions) as requested(id uuid, position integer)
   where photo.profile_id = p_profile_id and photo.id = requested.id;
$$;
revoke all on function public.reorder_profile_cover_photos(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reorder_profile_cover_photos(uuid, jsonb) to service_role;

alter table public.social_content_reports drop constraint social_content_reports_reason_check;
alter table public.social_content_reports add constraint social_content_reports_reason_check
  check (reason in ('harassment', 'hate', 'threat', 'doxxing', 'spam', 'other', 'child_abuse_imagery', 'terrorism'));
alter table public.social_content_reports add column if not exists illegal_content_category text
  check (illegal_content_category in ('child_abuse_imagery', 'terrorism'));

alter table public.social_posts drop constraint if exists social_posts_hashtag_count_check;
alter table public.social_posts alter column moderation_state set default 'approved';
alter table public.social_post_media alter column moderation_state set default 'approved';
alter table public.social_post_extra_photos alter column moderation_state set default 'approved';
alter table public.social_comments alter column moderation_state set default 'approved';
alter table public.social_quotes alter column moderation_state set default 'approved';
alter table public.social_post_videos alter column review_state set default 'approved';
drop trigger social_posts_queue_moderation_insert on public.social_posts;
drop trigger social_posts_queue_moderation_update on public.social_posts;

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
      and post.photo_media_id is not distinct from new.media_id
      and post.author_profile_id = new.author_profile_id
  ) or public.social_interaction_blocked(new.author_profile_id, new.target_profile_id)
  then raise exception 'invalid Social tag';
  end if;
  return new;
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
      or p_byte_size is not null or p_photo_alt_text is not null))
    or (p_media_id is not null and (p_sha256 is null or p_width is null or p_height is null
      or p_byte_size is null or p_photo_alt_text is null))
  then raise exception 'invalid Social photo';
  end if;
  if p_media_id is not null then
    select * into v_upload from public.social_post_media_uploads upload
      where upload.media_id=p_media_id and upload.owner_profile_id=p_author_profile_id
        and upload.object_key=p_object_key and upload.sha256=p_sha256 and upload.width=p_width
        and upload.height=p_height and upload.byte_size=p_byte_size and upload.state='staged'
      for update;
    if v_upload.media_id is null then raise exception 'invalid Social photo reservation'; end if;
    insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
    values (p_media_id,v_upload.generation,p_author_profile_id,p_object_key,p_sha256,p_width,p_height,p_byte_size,
      'approved');
    delete from public.social_post_media_uploads where media_id=p_media_id;
  end if;
  insert into public.social_posts(
    author_profile_id,author_handle,kind,visibility,body,area_slug,venue_id,hashtags,
    comment_policy,photo_media_id,photo_alt_text,feature_status,moderation_state,moderated_at
  ) values (
    p_author_profile_id,p_author_handle,p_kind,p_visibility,p_body,p_area_slug,p_venue_id,
    coalesce(p_hashtags,'{}'),p_comment_policy,p_media_id,p_photo_alt_text,
    case when p_kind='feature_request' then 'submitted' else null end,
    'approved', now()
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
      insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id,state,decided_at,audience_visibility,audience_revision)
      values (v_post.id,p_media_id,p_author_profile_id,v_target.id,'approved',now(),v_post.visibility,v_post.revision);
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
  if p_photo_media_id is not null and v_old.photo_media_id is distinct from p_photo_media_id
    and not exists (select 1 from public.social_post_media where id=p_photo_media_id and moderation_state='approved')
  then raise exception 'unchecked Social photo'; end if;
  update public.social_posts post set
    kind=p_kind, visibility=p_visibility, body=p_body, area_slug=p_area_slug,
    venue_id=p_venue_id, hashtags=p_hashtags, comment_policy=p_comment_policy,
    photo_media_id=p_photo_media_id, photo_alt_text=p_photo_alt_text,
    feature_status=case when p_kind='feature_request' then coalesce(post.feature_status,'submitted') else null end,
    feature_staff_response=case when p_kind='feature_request' then post.feature_staff_response else null end,
    revision=post.revision + case when p_content_changed then 1 else 0 end,
    mutation_version=post.mutation_version + 1,
    edited_at=case when p_content_changed then now() else post.edited_at end,
    moderation_state=case when length(trim(coalesce(p_body,''))) > 0 or post.has_video
      or exists (select 1 from public.social_post_media media
        where media.id=p_photo_media_id and media.moderation_state='approved')
      or exists (select 1 from public.social_post_extra_photos photo
        where photo.post_id=post.id and photo.moderation_state='approved')
      then 'approved' else 'needs_review' end,
    moderated_at=coalesce(post.moderated_at,now()),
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
    update public.social_post_tag_proposals
    set audience_visibility=v_new.visibility, audience_revision=v_new.revision
    where post_id=v_new.id and media_id is not distinct from v_new.photo_media_id and state='approved';
  end if;
  if v_old.photo_media_id is distinct from v_new.photo_media_id then
    if v_old.photo_media_id is not null and v_new.photo_media_id is null then
      update public.social_post_tag_proposals proposal
      set media_id=null, audience_visibility=v_new.visibility, audience_revision=v_new.revision
      where proposal.post_id=v_new.id and proposal.media_id=v_old.photo_media_id and proposal.state='approved'
        and not public.social_interaction_blocked(p_author_profile_id,proposal.target_profile_id);
    end if;
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action)
    select id,p_author_profile_id,'cancel' from public.social_post_tag_proposals
    where post_id=v_new.id and media_id is not distinct from v_old.photo_media_id and state in ('proposed','approved');
    update public.social_post_tag_proposals set state='cancelled',decided_at=now()
    where post_id=v_new.id and media_id is not distinct from v_old.photo_media_id and state in ('proposed','approved');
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

create function public.edit_social_post_with_tags(
  p_post_id uuid, p_author_profile_id uuid, p_expected_mutation_version integer,
  p_kind text, p_visibility text, p_body text, p_area_slug text, p_venue_id text,
  p_hashtags text[], p_comment_policy text, p_photo_media_id uuid, p_photo_alt_text text,
  p_content_changed boolean, p_tag_handles text[]
) returns setof public.social_posts language plpgsql security definer set search_path=public as $$
declare
  v_old public.social_posts;
  v_post public.social_posts;
  v_target record;
  v_proposal uuid;
  v_count integer;
  v_changed boolean;
begin
  select * into v_old from public.social_posts where id=p_post_id and author_profile_id=p_author_profile_id
    and status='visible' and mutation_version=p_expected_mutation_version for update;
  if v_old.id is null then return; end if;
  p_tag_handles := coalesce(p_tag_handles,'{}');
  select count(distinct profile.id)::integer into v_count from public.profiles profile
    where lower(profile.handle)=any(p_tag_handles) and profile.id<>p_author_profile_id
      and not public.social_interaction_blocked(p_author_profile_id,profile.id);
  if v_count<>cardinality(p_tag_handles)
    or exists (select 1 from unnest(p_tag_handles) handle where handle !~ '^[a-z0-9_]{1,30}$')
  then raise exception 'invalid Social tags'; end if;
  select coalesce(array_agg(lower(profile.handle) order by lower(profile.handle)), '{}'::text[])
    is distinct from (select coalesce(array_agg(handle order by handle), '{}'::text[]) from unnest(p_tag_handles) handle)
    into v_changed from public.social_post_tag_proposals proposal
    join public.profiles profile on profile.id=proposal.target_profile_id
    where proposal.post_id=p_post_id and proposal.media_id is not distinct from p_photo_media_id
      and proposal.state='approved';
  select * into v_post from public.edit_social_post(p_post_id,p_author_profile_id,p_expected_mutation_version,
    p_kind,p_visibility,p_body,p_area_slug,p_venue_id,p_hashtags,p_comment_policy,
    p_photo_media_id,p_photo_alt_text,p_content_changed);
  if v_post.id is null then return; end if;
  if v_changed and v_post.mutation_version=v_old.mutation_version then
    update public.social_posts set mutation_version=mutation_version+1, updated_at=now()
      where id=p_post_id returning * into v_post;
    insert into public.social_post_edit_audit(post_id,actor_profile_id,from_mutation_version,to_mutation_version,changed_fields,previous_digest,next_digest)
      values(p_post_id,p_author_profile_id,v_old.mutation_version,v_post.mutation_version,array['tags'],
        public.social_post_digest(v_old),public.social_post_digest(v_post));
  end if;
  insert into public.social_post_tag_events(proposal_id,actor_profile_id,action)
    select proposal.id,p_author_profile_id,'cancel' from public.social_post_tag_proposals proposal
    join public.profiles profile on profile.id=proposal.target_profile_id
    where proposal.post_id=p_post_id and proposal.media_id is not distinct from p_photo_media_id
      and proposal.state='approved' and not (lower(profile.handle)=any(p_tag_handles));
  update public.social_post_tag_proposals proposal set state='cancelled',decided_at=now()
    from public.profiles profile where proposal.target_profile_id=profile.id and proposal.post_id=p_post_id
      and proposal.media_id is not distinct from p_photo_media_id and proposal.state='approved'
      and not (lower(profile.handle)=any(p_tag_handles));
  for v_target in select profile.id from public.profiles profile where lower(profile.handle)=any(p_tag_handles) loop
    select proposal.id into v_proposal from public.social_post_tag_proposals proposal
      where proposal.post_id=p_post_id and proposal.media_id is not distinct from p_photo_media_id
        and proposal.target_profile_id=v_target.id order by proposal.created_at desc limit 1;
    if v_proposal is null then
      insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id,state,decided_at,audience_visibility,audience_revision)
        values(p_post_id,p_photo_media_id,p_author_profile_id,v_target.id,'approved',now(),v_post.visibility,v_post.revision)
        returning id into v_proposal;
      insert into public.social_post_tag_events(proposal_id,actor_profile_id,action) values(v_proposal,p_author_profile_id,'propose');
      insert into public.social_notifications(recipient_profile_id,actor_profile_id,kind,source_post_id,source_content_id)
        values(v_target.id,p_author_profile_id,'tag_proposal',p_post_id,v_proposal) on conflict do nothing;
    else
      update public.social_post_tag_proposals set state='approved',decided_at=now(),audience_visibility=v_post.visibility,
        audience_revision=v_post.revision where id=v_proposal and state in ('cancelled','approved');
    end if;
  end loop;
  return next v_post;
end; $$;
revoke all on function public.edit_social_post_with_tags(uuid,uuid,integer,text,text,text,text,text,text[],text,uuid,text,boolean,text[]) from public,anon,authenticated;
grant execute on function public.edit_social_post_with_tags(uuid,uuid,integer,text,text,text,text,text,text[],text,uuid,text,boolean,text[]) to service_role;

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
    and post.photo_media_id is not distinct from proposal.media_id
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
    and post.photo_media_id is not distinct from proposal.media_id
    and proposal.audience_visibility=post.visibility
    and public.social_post_readable(post,p_viewer)
    and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
    and not public.social_interaction_blocked(p_viewer,proposal.target_profile_id)
    and not public.social_interaction_blocked(post.author_profile_id,proposal.target_profile_id);
$$;

alter table public.social_posts drop constraint social_posts_hidden_name_shape;
alter table public.social_posts add constraint social_posts_hidden_name_shape
  check (not author_name_hidden or visibility = 'public');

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
  if p_visibility <> 'public' then
    raise exception 'hidden name post must be public';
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

create or replace function public.read_social_tag_inbox(
  p_viewer uuid,p_lane text,p_before_created_at timestamptz default null,
  p_before_id uuid default null,p_limit integer default 20
)
returns table(
  proposal_id uuid,post_id uuid,media_id uuid,author_handle text,state text,
  visibility text,photo_alt_text text,audience_visibility text,
  review_revision integer,audience_revision integer,audience_shown_at timestamptz,created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_lane not in ('proposed','approved') or p_limit<1 or p_limit>51
    or ((p_before_created_at is null) <> (p_before_id is null))
  then raise exception 'invalid tag inbox request'; end if;
  return query select proposal.id,proposal.post_id,
    case when post.status='visible' and post.moderation_state='approved'
      and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
      and post.photo_media_id=proposal.media_id
      and media.moderation_state='approved' and media.attachment_state='active'
      then proposal.media_id else null end,
    case when post.author_name_hidden then null else author.handle end,proposal.state,
    case when proposal.state='approved' then proposal.audience_visibility else post.visibility end,
    case when post.status='visible' and post.moderation_state='approved'
      and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
      and post.photo_media_id=proposal.media_id
      and media.moderation_state='approved' and media.attachment_state='active'
      then post.photo_alt_text else null end,
    proposal.audience_visibility,
    post.revision,proposal.audience_revision,proposal.audience_shown_at,proposal.created_at
  from public.social_post_tag_proposals proposal
  join public.social_posts post on post.id=proposal.post_id
  join public.profiles author on author.id=proposal.author_profile_id
  left join public.social_post_media media on media.id=proposal.media_id
  where proposal.target_profile_id=p_viewer and proposal.state=p_lane
    and (p_before_created_at is null or (proposal.created_at,proposal.id)<(p_before_created_at,p_before_id))
    and (p_lane='approved' or (
      post.status='visible' and post.moderation_state='approved'
      and media.moderation_state='approved' and media.attachment_state='active'
      and post.photo_media_id=proposal.media_id
      and not public.social_interaction_blocked(p_viewer,post.author_profile_id)
    ))
  order by proposal.created_at desc,proposal.id desc limit p_limit;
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
declare v_post public.social_posts; v_target record; v_upload public.social_post_media_uploads; v_targets uuid[];
begin
  if p_photo_media_id is null or p_object_key is null or p_sha256 is null
    or p_width is null or p_height is null or p_byte_size is null or p_photo_alt_text is null then raise exception 'invalid Social photo edit'; end if;
  select * into v_post from public.social_posts post
    where post.id=p_post_id and post.author_profile_id=p_author_profile_id
      and post.status='visible' and post.mutation_version=p_expected_mutation_version for update;
  if v_post.id is null then raise exception 'edit conflict'; end if;
  if p_tag_handles is null then
    select coalesce(array_agg(target_profile_id), '{}'::uuid[]) into v_targets
    from public.social_post_tag_proposals
    where post_id=p_post_id and media_id is not distinct from v_post.photo_media_id and state='approved';
  end if;
  select * into v_upload from public.social_post_media_uploads upload
    where upload.media_id=p_photo_media_id and upload.owner_profile_id=p_author_profile_id
      and upload.object_key=p_object_key and upload.sha256=p_sha256 and upload.width=p_width
      and upload.height=p_height and upload.byte_size=p_byte_size and upload.state='staged'
    for update;
  if v_upload.media_id is null then raise exception 'invalid Social photo reservation'; end if;
  insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
  values(p_photo_media_id,v_upload.generation,p_author_profile_id,p_object_key,p_sha256,p_width,p_height,p_byte_size,
    'approved');
  delete from public.social_post_media_uploads where media_id=p_photo_media_id;
  select * into v_post from public.edit_social_post(p_post_id,p_author_profile_id,p_expected_mutation_version,
    p_kind,p_visibility,p_body,p_area_slug,p_venue_id,p_hashtags,p_comment_policy,
    p_photo_media_id,p_photo_alt_text,p_content_changed);
  if v_post.id is null then raise exception 'edit conflict'; end if;
  for v_target in select profile.id from public.profiles profile
    where (p_tag_handles is null and profile.id=any(v_targets)
        and not public.social_interaction_blocked(p_author_profile_id,profile.id))
      or (p_tag_handles is not null and lower(profile.handle)=any(p_tag_handles)
        and profile.id<>p_author_profile_id
        and not public.social_interaction_blocked(p_author_profile_id,profile.id))
  loop
    insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id,state,decided_at,audience_visibility,audience_revision)
    values(v_post.id,p_photo_media_id,p_author_profile_id,v_target.id,'approved',now(),v_post.visibility,v_post.revision) returning id,target_profile_id into v_target;
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action) values(v_target.id,p_author_profile_id,'propose');
    insert into public.social_notifications(recipient_profile_id,actor_profile_id,kind,source_post_id,source_content_id)
    values(v_target.target_profile_id,p_author_profile_id,'tag_proposal',v_post.id,v_target.id) on conflict do nothing;
  end loop;
  if p_tag_handles is not null and (select count(*) from public.social_post_tag_proposals where post_id=v_post.id and media_id=p_photo_media_id)
      <> cardinality(p_tag_handles) then raise exception 'invalid Social tags'; end if;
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

  insert into public.social_comments(post_id, author_profile_id, author_handle, body, idempotency_key_hash, payload_digest, moderation_state)
  values (p_post_id, p_actor, p_author_handle, p_body, p_idempotency_key_hash, p_payload_digest, 'approved')
  on conflict (author_profile_id, idempotency_key_hash) do nothing returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.social_comments where author_profile_id = p_actor and idempotency_key_hash = p_idempotency_key_hash;
    if v_row.payload_digest <> p_payload_digest then raise exception 'idempotency conflict'; end if;
  elsif v_post.author_profile_id <> p_actor then
    insert into public.social_notifications(recipient_profile_id, actor_profile_id, kind, source_post_id, source_content_id)
    values (v_post.author_profile_id, p_actor, 'comment', p_post_id, v_row.id)
    on conflict do nothing;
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
  insert into public.social_quotes(source_post_id, author_profile_id, author_handle, body, visibility, idempotency_key_hash, payload_digest, moderation_state)
  values (p_post_id, p_actor, p_author_handle, p_body, p_visibility, p_idempotency_key_hash, p_payload_digest, 'approved')
  on conflict (author_profile_id, idempotency_key_hash) do nothing returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.social_quotes where author_profile_id = p_actor and idempotency_key_hash = p_idempotency_key_hash;
    if v_row.payload_digest <> p_payload_digest then raise exception 'idempotency conflict'; end if;
  elsif v_post.author_profile_id <> p_actor then
    insert into public.social_notifications(recipient_profile_id, actor_profile_id, kind, source_post_id, source_content_id)
    values (v_post.author_profile_id, p_actor, 'quote', p_post_id, v_row.id)
    on conflict do nothing;
  end if;
  return next v_row;
end;
$$;


drop function if exists public.create_social_short_video_post(uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric,text[]);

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
    comment_policy, author_name_hidden, has_video, feature_status, moderation_state, moderated_at
  ) values (
    p_author_profile_id, p_author_handle, p_kind, p_visibility, p_body, p_area_slug, p_venue_id,
    coalesce(p_hashtags, '{}'), p_comment_policy, p_name_hidden, true,
    case when p_kind = 'feature_request' then 'submitted' else null end, 'approved', now()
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

create function public.create_social_short_video_post(
  p_author_profile_id uuid, p_author_handle text, p_kind text, p_visibility text, p_body text,
  p_area_slug text, p_venue_id text, p_hashtags text[], p_comment_policy text, p_name_hidden boolean,
  p_idempotency_key text, p_request_digest text, p_upload_id uuid, p_source_bytes bigint,
  p_clip_bytes bigint, p_duration_seconds numeric, p_clip_object_key text, p_tag_handles text[] default '{}'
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
  v_target record;
  v_tag_count integer;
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
    ) then raise exception 'idempotency conflict'; end if;
    return query select * from public.social_posts where id = v_request.post_id;
    return;
  end if;

  if p_clip_object_key is null or p_clip_object_key !~ ('^social-video/' || p_author_profile_id::text || '/videos/' || p_upload_id::text || '/[0-9a-f-]{36}/clip[.]mp4$') then
    raise exception 'invalid Social video key';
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
    comment_policy, author_name_hidden, has_video, feature_status, moderation_state, moderated_at
  ) values (
    p_author_profile_id, p_author_handle, p_kind, p_visibility, p_body, p_area_slug, p_venue_id,
    coalesce(p_hashtags, '{}'), p_comment_policy, p_name_hidden, true,
    case when p_kind = 'feature_request' then 'submitted' else null end, 'approved', now()
  ) returning * into v_post;
  select count(distinct profile.id)::integer into v_tag_count
    from public.profiles profile
    where lower(profile.handle) = any(coalesce(p_tag_handles, '{}'))
      and profile.id <> p_author_profile_id
      and not public.social_interaction_blocked(p_author_profile_id, profile.id);
  if v_tag_count <> cardinality(coalesce(p_tag_handles, '{}'))
    or exists (select 1 from unnest(p_tag_handles) handle where handle !~ '^[a-z0-9_]{1,30}$')
  then raise exception 'invalid Social tags'; end if;
  for v_target in select profile.id from public.profiles profile where lower(profile.handle) = any(p_tag_handles) loop
    insert into public.social_post_tag_proposals(post_id,media_id,author_profile_id,target_profile_id,state,decided_at,audience_visibility,audience_revision)
    values (v_post.id,null,p_author_profile_id,v_target.id,'approved',now(),v_post.visibility,v_post.revision);
  end loop;
  for v_target in select proposal.id, proposal.target_profile_id from public.social_post_tag_proposals proposal where proposal.post_id=v_post.id loop
    insert into public.social_post_tag_events(proposal_id,actor_profile_id,action) values (v_target.id,p_author_profile_id,'propose');
    insert into public.social_notifications(recipient_profile_id,actor_profile_id,kind,source_post_id,source_content_id)
    values (v_target.target_profile_id,p_author_profile_id,'tag_proposal',v_post.id,v_target.id) on conflict do nothing;
  end loop;
  perform public.attach_social_post_video(
    v_post.id, p_author_profile_id, p_upload_id, p_source_bytes, p_duration_seconds
  );
  update public.social_post_videos
    set object_key = p_clip_object_key,
      content_type = 'video/mp4', byte_size = p_clip_bytes
    where post_id = v_post.id;
  update public.social_video_uploads set source_cleanup_due = true where id = p_upload_id;
  insert into public.social_post_create_requests (author_profile_id, idempotency_key, request_digest, post_id)
    values (p_author_profile_id, p_idempotency_key, p_request_digest, v_post.id);
  return next v_post;
end;
$$;

revoke all on function public.create_social_short_video_post(uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric,text,text[]) from public, anon, authenticated;
grant execute on function public.create_social_short_video_post(uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric,text,text[]) to service_role;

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
  update public.social_posts post
  set moderation_state = 'approved', moderated_at = now()
  where post.id = p_post_id and post.moderation_state in ('pending', 'needs_review')
    and exists (select 1 from public.social_post_extra_photos photo
      where photo.media_id = p_media_id and photo.moderation_state = 'approved');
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
     or v_upload.claimed_post_id is not null or v_upload.source_cleanup_due or v_upload.expires_at <= now()
     then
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
      (post_id, author_profile_id, upload_id, object_key, content_type, byte_size, duration_seconds, review_state, reviewed_at)
    values
      (p_post_id, p_owner_profile_id, p_upload_id, v_upload.object_key, v_upload.content_type, p_byte_size, p_duration_seconds, 'approved', now())
    returning v.post_id, v.review_state;
end;
$$;

create or replace function public.complete_social_story_upload(p_author uuid, p_story uuid, p_state text, p_upload uuid default null)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_story public.social_stories;
begin
  if p_state is null or p_state not in ('approved', 'pending') then return false; end if;
  select * into v_story from public.social_stories
    where id = p_story and author_profile_id = p_author and state = 'uploading'
      and created_at > now() - interval '24 hours' for update;
  if not found then return false; end if;
  if v_story.kind = 'video' then
    if p_upload is null then return false; end if;
    update public.social_video_uploads set source_cleanup_due = true
      where id = p_upload and owner_profile_id = p_author and claimed_post_id is null
        and not source_cleanup_due and expires_at > now();
    if not found then raise exception 'Social video upload not found'; end if;
  elsif p_upload is not null then
    return false;
  end if;
  update public.social_stories set state = 'approved' where id = p_story;
  return true;
end;
$$;

create or replace function public.social_stories_for_review()
returns table (id uuid, kind text, caption text, created_at timestamptz, reported boolean, review_revision integer)
language sql stable set search_path = '' as $$
  select story.id, story.kind, story.caption, story.created_at, story.state = 'approved', story.review_revision
  from public.social_stories story
  where story.created_at > now() - interval '24 hours' and story.state = 'approved' and exists (
      select 1 from public.social_story_activity where story_id = story.id and reported_at is not null
    )
  order by story.created_at, story.id
  limit 50;
$$;

alter table public.social_story_activity add column if not exists illegal_content_category text
  check (illegal_content_category in ('child_abuse_imagery', 'terrorism'));

create function public.review_social_story(p_story uuid, p_decision text, p_expected_revision integer, p_category text)
returns boolean language plpgsql set search_path = '' as $$
begin
  if p_decision not in ('approved', 'rejected') or p_decision is null
    or (p_decision = 'rejected' and (p_category is null or p_category not in ('child_abuse_imagery', 'terrorism')))
    or (p_decision = 'approved' and p_category is not null) then return false; end if;
  update public.social_stories set state = p_decision, review_revision = review_revision + 1 where id = p_story
    and review_revision = p_expected_revision
    and created_at > now() - interval '24 hours'
    and state = 'approved' and exists (
      select 1 from public.social_story_activity where story_id = p_story and reported_at is not null
    );
  if not found then return false; end if;
  update public.social_story_activity set reported_at = null, illegal_content_category = p_category
    where story_id = p_story and reported_at is not null;
  return true;
end;
$$;
revoke all on function public.review_social_story(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.review_social_story(uuid, text, integer, text) to service_role;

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
        and (upload.object_key = video.object_key or video.object_key = 'social-video/' || upload.id || '/clip.mp4' or video.object_key ~ ('^social-video/' || upload.id::text || '/[0-9a-f-]{36}/clip[.]mp4$') or video.object_key ~ ('^social-video/' || upload.owner_profile_id::text || '/videos/' || upload.id::text || '/[0-9a-f-]{36}/clip[.]mp4$'))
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

create function pubmax_private.preserve_cover_report_reason() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'profiles' then
    if old.cover_report_count > 0 and old.cover_moderated_at is null
      and coalesce(old.cover_report_reason, '') not in ('spam', 'other')
      and new.cover_report_reason in ('spam', 'other')
      and new.cover_generation = old.cover_generation then
      new.cover_report_reason := old.cover_report_reason;
    end if;
  else
    if old.report_count > 0 and old.moderated_at is null
      and coalesce(old.report_reason, '') not in ('spam', 'other')
      and new.report_reason in ('spam', 'other') then
      new.report_reason := old.report_reason;
    end if;
  end if;
  return new;
end;
$$;
create trigger preserve_cover_report_reason before update of cover_report_reason on public.profiles
for each row execute function pubmax_private.preserve_cover_report_reason();
create trigger preserve_cover_report_reason before update of report_reason on public.profile_cover_photos
for each row execute function pubmax_private.preserve_cover_report_reason();

create table if not exists public.profile_cover_illegal_evidence (
  id uuid primary key default gen_random_uuid(),
  cover_id uuid not null, profile_id uuid not null, object_key text not null,
  decision_category text not null check (decision_category in ('child_abuse_imagery', 'terrorism')),
  decided_by uuid not null references public.private_social_staff_roles(id),
  decided_at timestamptz not null default now(),
  report_count integer not null, report_actors text[] not null,
  reported_at timestamptz, report_reason text
);
alter table public.profile_cover_illegal_evidence enable row level security;
create index if not exists profile_cover_illegal_evidence_decided_by_idx on public.profile_cover_illegal_evidence(decided_by);
revoke all on public.profile_cover_illegal_evidence from public, anon, authenticated;
grant select, insert on public.profile_cover_illegal_evidence to service_role;
create or replace function pubmax_private.can_read_cover_evidence() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.private_social_staff_roles staff
    join public.profiles profile on profile.id = staff.profile_id
    where profile.user_id = auth.uid() and staff.active and staff.revoked_at is null and staff.role = 'moderator');
$$;
revoke all on function pubmax_private.can_read_cover_evidence() from public, anon;
grant execute on function pubmax_private.can_read_cover_evidence() to authenticated;
drop policy if exists profile_cover_evidence_moderator_read on public.profile_cover_illegal_evidence;
create policy profile_cover_evidence_moderator_read on public.profile_cover_illegal_evidence
  for select to authenticated using (pubmax_private.can_read_cover_evidence());

create function public.remove_reported_profile_cover(p_handle text, p_cover_id uuid, p_category text, p_staff_role_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles; v_cover public.profile_cover_photos;
begin
  if p_category is null or p_category not in ('child_abuse_imagery', 'terrorism') or not exists (
    select 1 from public.private_social_staff_roles where id = p_staff_role_id and active and revoked_at is null and role = 'moderator'
  ) then return false; end if;
  select * into v_profile from public.profiles where handle = lower(btrim(p_handle)) for update;
  if v_profile.id is null then return false; end if;
  select * into v_cover from public.profile_cover_photos where profile_id = v_profile.id
    and (id = p_cover_id or (p_cover_id is null and generation = v_profile.cover_generation))
    and moderation_state = 'approved' and (
      (report_count > 0 and moderated_at is null)
      or (generation = v_profile.cover_generation and v_profile.cover_report_count > 0
        and v_profile.cover_moderated_at is null)
    ) for update;
  if v_cover.id is null then
    if p_cover_id is not null or v_profile.cover_object_key is null or v_profile.cover_generation is null
      or v_profile.cover_moderation_state is distinct from 'approved' or coalesce(v_profile.cover_report_count, 0) <= 0
      or v_profile.cover_moderated_at is not null
      or exists (select 1 from public.profile_cover_photos where profile_id = v_profile.id and generation = v_profile.cover_generation)
    then return false; end if;
    insert into public.profile_cover_illegal_evidence(cover_id, profile_id, object_key, decision_category, decided_by,
      report_count, report_actors, reported_at, report_reason)
    values (v_profile.cover_generation, v_profile.id, v_profile.cover_object_key, p_category, p_staff_role_id,
      v_profile.cover_report_count, v_profile.cover_report_actors, v_profile.cover_reported_at, v_profile.cover_report_reason);
    update public.profiles set cover_moderation_state = 'hidden', cover_moderated_at = now(),
      cover_moderator_note = p_category, updated_at = now() where id = v_profile.id;
    return true;
  end if;
  insert into public.profile_cover_illegal_evidence(cover_id, profile_id, object_key, decision_category, decided_by,
    report_count, report_actors, reported_at, report_reason)
  values (v_cover.id, v_profile.id, v_cover.object_key, p_category, p_staff_role_id,
    case when v_cover.report_count > 0 and v_cover.moderated_at is null then v_cover.report_count else v_profile.cover_report_count end,
    case when v_cover.report_count > 0 and v_cover.moderated_at is null then v_cover.report_actors else v_profile.cover_report_actors end,
    case when v_cover.report_count > 0 and v_cover.moderated_at is null then v_cover.reported_at else v_profile.cover_reported_at end,
    case when v_cover.report_count > 0 and v_cover.moderated_at is null then v_cover.report_reason else v_profile.cover_report_reason end);
  update public.profile_cover_photos set moderation_state = 'hidden', moderated_at = now(), moderator_note = p_category
    where id = v_cover.id;
  update public.profiles set cover_moderation_state = 'hidden', cover_moderated_at = now(),
    cover_moderator_note = p_category, updated_at = now()
    where id = v_profile.id and cover_generation = v_cover.generation;
  return true;
end;
$$;
revoke all on function public.remove_reported_profile_cover(text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.remove_reported_profile_cover(text, uuid, text, uuid) to service_role;

create function public.detach_profile_covers_for_purge(p_profile_id uuid)
returns text[] language plpgsql security definer set search_path = '' as $$
declare v_keys text[];
begin
  perform 1 from public.profiles where id = p_profile_id for update;
  if not found then return null; end if;
  delete from public.profile_cover_photos where profile_id = p_profile_id;
  update public.profiles set cover_object_key = null, cover_generation = null, cover_moderation_state = null,
    cover_report_actors = '{}', cover_report_count = 0, cover_reported_at = null, cover_report_reason = null,
    cover_moderated_at = null, cover_moderator_note = null, updated_at = now() where id = p_profile_id;
  select coalesce(array_agg(distinct object_key), '{}'::text[]) into v_keys
    from public.profile_cover_illegal_evidence where profile_id = p_profile_id;
  return v_keys;
end;
$$;
revoke all on function public.detach_profile_covers_for_purge(uuid) from public, anon, authenticated;
grant execute on function public.detach_profile_covers_for_purge(uuid) to service_role;

create function public.replace_profile_cover_for_owner(p_profile_id uuid, p_expected_generation uuid, p_new_generation uuid, p_new_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles; v_preserve boolean;
begin
  select * into v_profile from public.profiles where id = p_profile_id and tombstoned_at is null for update;
  if v_profile.id is null or v_profile.cover_generation is distinct from p_expected_generation then return null; end if;
  select exists(select 1 from public.profile_cover_illegal_evidence where object_key = v_profile.cover_object_key)
    or exists(select 1 from public.profile_cover_photos where profile_id = p_profile_id and object_key = v_profile.cover_object_key)
    into v_preserve;
  update public.profiles set cover_object_key = p_new_key, cover_generation = p_new_generation,
    cover_moderation_state = case when p_new_key is null then null else 'approved' end,
    cover_report_actors = '{}', cover_report_count = 0, cover_reported_at = null, cover_report_reason = null,
    cover_moderated_at = null, cover_moderator_note = null, updated_at = now() where id = p_profile_id;
  return jsonb_build_object('old_key', v_profile.cover_object_key, 'preserve_object', v_preserve);
end;
$$;
revoke all on function public.replace_profile_cover_for_owner(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.replace_profile_cover_for_owner(uuid, uuid, uuid, text) to service_role;

create function public.remove_profile_cover_for_owner(p_profile_id uuid, p_cover_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles; v_cover public.profile_cover_photos; v_preserve boolean;
begin
  select * into v_profile from public.profiles where id = p_profile_id for update;
  if v_profile.id is null then return null; end if;
  select * into v_cover from public.profile_cover_photos where id = p_cover_id and profile_id = p_profile_id for update;
  if v_cover.id is null then return null; end if;
  select exists(select 1 from public.profile_cover_illegal_evidence where object_key = v_cover.object_key) into v_preserve;
  delete from public.profile_cover_photos where id = v_cover.id;
  update public.profiles set cover_object_key = null, cover_generation = null, cover_moderation_state = null,
    cover_report_actors = '{}', cover_report_count = 0, cover_reported_at = null, cover_report_reason = null,
    cover_moderated_at = null, cover_moderator_note = null, updated_at = now()
    where id = p_profile_id and cover_generation = v_cover.generation and cover_object_key = v_cover.object_key;
  return jsonb_build_object('cover', to_jsonb(v_cover), 'preserve_object', v_preserve);
end;
$$;
revoke all on function public.remove_profile_cover_for_owner(uuid, uuid) from public, anon, authenticated;
grant execute on function public.remove_profile_cover_for_owner(uuid, uuid) to service_role;

create function public.mirror_profile_cover_if_approved(p_handle text, p_cover_id uuid, p_object_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_profile_id uuid; v_cover public.profile_cover_photos;
begin
  select id into v_profile_id from public.profiles where handle = lower(btrim(p_handle)) for update;
  if v_profile_id is null then return false; end if;
  select * into v_cover from public.profile_cover_photos where id = p_cover_id and profile_id = v_profile_id
    and object_key = p_object_key and moderation_state = 'approved' for update;
  if v_cover.id is null then return false; end if;
  update public.profiles set cover_object_key = v_cover.object_key, cover_generation = v_cover.generation,
    cover_moderation_state = 'approved', cover_report_actors = '{}', cover_report_count = 0,
    cover_reported_at = null, cover_report_reason = null, cover_moderated_at = null, cover_moderator_note = null,
    updated_at = now() where id = v_profile_id;
  return true;
end;
$$;
revoke all on function public.mirror_profile_cover_if_approved(text, uuid, text) from public, anon, authenticated;
grant execute on function public.mirror_profile_cover_if_approved(text, uuid, text) to service_role;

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
  v_generation uuid;
  stamped_at timestamptz := now();
begin
  if p_state is null or p_state not in ('approved', 'hidden') then return false; end if;

  select id, cover_generation into v_profile_id, v_generation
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

  update public.profile_cover_photos photo
     set moderation_state = p_state,
         moderated_at = stamped_at,
         moderator_note = coalesce(nullif(btrim(p_note), ''), photo.moderator_note)
   where photo.profile_id = v_profile_id
     and (p_state = 'hidden' or photo.generation = v_generation or not exists (
       select 1 from public.profile_cover_illegal_evidence evidence where evidence.cover_id = photo.id
     ));
  return true;
end;
$$;

create or replace function public.moderate_profile_cover_photo_across_stores(
  p_handle text, p_cover_id uuid, p_state text, p_note text default null
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_profile_id uuid;
  v_generation uuid;
  stamped_at timestamptz := now();
begin
  if p_state is distinct from 'approved' then return false; end if;
  select id into v_profile_id from public.profiles
    where handle = lower(btrim(p_handle)) for update;
  if v_profile_id is null then return false; end if;
  select generation into v_generation from public.profile_cover_photos
    where id = p_cover_id and profile_id = v_profile_id
    for update;
  if v_generation is null then return false; end if;
  update public.profile_cover_photos set moderation_state = p_state,
    moderated_at = stamped_at, moderator_note = coalesce(nullif(btrim(p_note), ''), moderator_note)
    where id = p_cover_id and profile_id = v_profile_id;
  update public.profiles set cover_moderation_state = p_state,
    cover_moderated_at = stamped_at,
    cover_moderator_note = coalesce(nullif(btrim(p_note), ''), cover_moderator_note), updated_at = stamped_at
    where id = v_profile_id and cover_generation = v_generation and cover_object_key is not null;
  return true;
end;
$$;
revoke all on function public.moderate_profile_cover_photo_across_stores(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.moderate_profile_cover_photo_across_stores(text, uuid, text, text) to service_role;

create function public.remove_reported_social_content_admin(p_staff_role_id uuid, p_report_id uuid, p_category text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_report public.social_content_reports;
begin
  if not exists (
    select 1 from public.private_social_staff_roles
    where id = p_staff_role_id and active and revoked_at is null and role = 'moderator'
  ) then raise exception 'staff required'; end if;

  select * into v_report from public.social_content_reports
  where id = p_report_id and content_kind in ('post', 'comment', 'quote')
    and state in ('queued', 'reviewing')
    and p_category in ('child_abuse_imagery', 'terrorism')
  for update;
  if not found then return false; end if;

  update public.social_content_reports set illegal_content_category = p_category where id = v_report.id;
  if v_report.content_kind = 'post' then
    update public.social_posts
    set status = 'hidden', mutation_version = mutation_version + 1, updated_at = now()
    where id = v_report.content_id and status = 'visible';
    if found then
      insert into public.social_post_moderation_actions(staff_role_id, post_id, action)
      values (p_staff_role_id, v_report.content_id, 'hide');
    end if;
  else
    if v_report.content_kind = 'comment' then
      update public.social_comments set status = 'hidden', updated_at = now()
      where id = v_report.content_id and status = 'visible';
    else
      update public.social_quotes set status = 'hidden', updated_at = now()
      where id = v_report.content_id and status = 'visible';
    end if;
    if found then
      insert into public.social_moderation_actions(staff_role_id, content_kind, content_id, action)
      values (p_staff_role_id, v_report.content_kind, v_report.content_id, 'hide');
    end if;
  end if;
  return public.resolve_social_report_admin(p_staff_role_id, p_report_id);
end;
$$;

revoke all on function public.remove_reported_social_content_admin(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.remove_reported_social_content_admin(uuid,uuid,text) to service_role;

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
    ) || case when exists (
      select 1 from public.social_post_media media
      where media.id = post.photo_media_id and media.moderation_state = 'approved'
    ) then '{}'::jsonb else jsonb_build_object('photo_media_id', null, 'photo_alt_text', null) end
  ) projected
  where post.id = p_post_id
    and public.social_post_readable(post, p_viewer_profile_id)
    and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id);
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
    to_jsonb(post) || case when exists (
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
        select 1 from public.social_post_extra_photos photo
        where photo.post_id = post.id and photo.moderation_state = 'approved'
      )
      or exists (
        select 1 from public.social_post_videos video
        where video.post_id = post.id and video.review_state = 'approved'
      )
    )
  order by post.created_at desc, post.id desc
  limit least(greatest(coalesce(p_limit, 12), 1), 24);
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
    ) || case when exists (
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
        report.reason in ('threat', 'doxxing', 'child_abuse_imagery', 'terrorism') as urgent,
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
      order by report.reason in ('threat', 'doxxing', 'child_abuse_imagery', 'terrorism') desc, report.created_at, report.id
      limit p_limit
    ) item
  ), '[]'::jsonb);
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
    and post.status = 'visible'
    and (
      photo.owner_profile_id = p_viewer_profile_id
      or (
        photo.moderation_state = 'approved'
        and public.social_post_readable(post, p_viewer_profile_id)
        and not public.social_interaction_blocked(p_viewer_profile_id, post.author_profile_id)
      )
    );
$$;

update public.social_posts post
set moderation_state = 'approved', moderated_at = now()
where post.status = 'visible'
  and post.moderation_state in ('pending', 'needs_review');

update public.social_post_media set moderation_state = 'approved'
where attachment_state = 'active' and moderation_state in ('pending', 'needs_review');
update public.social_post_extra_photos set moderation_state = 'approved'
where moderation_state in ('pending', 'needs_review');

update public.social_post_videos video
set review_state = 'approved', reviewed_at = now()
from public.social_posts post
where video.post_id = post.id and post.status = 'visible' and video.review_state = 'held';

update public.social_comments comment
set status = 'visible', moderation_state = 'approved', updated_at = now()
where (comment.status = 'visible' and comment.moderation_state in ('pending', 'needs_review'))
  or (comment.status = 'hidden' and not exists (
    select 1 from public.social_moderation_actions action
    where action.content_kind = 'comment' and action.content_id = comment.id and action.action = 'hide'
  ));

update public.social_quotes quote
set status = 'visible', moderation_state = 'approved', updated_at = now()
where (quote.status = 'visible' and quote.moderation_state in ('pending', 'needs_review'))
  or (quote.status = 'hidden' and not exists (
    select 1 from public.social_moderation_actions action
    where action.content_kind = 'quote' and action.content_id = quote.id and action.action = 'hide'
  ));

update public.social_stories
set state = 'approved'
where state = 'pending';

update public.social_post_tag_proposals proposal
set state = 'approved', decided_at = now(),
  audience_visibility = post.visibility, audience_revision = post.revision
from public.social_posts post
where proposal.post_id = post.id and proposal.state = 'proposed';

update public.pint_drop_with_tags
set state = 'approved', decided_at = now()
where state = 'proposed';

commit;
