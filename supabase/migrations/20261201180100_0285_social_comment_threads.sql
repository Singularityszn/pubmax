begin;

alter table public.social_comments
  add column parent_comment_id uuid references public.social_comments(id) on delete cascade,
  add constraint social_comment_not_own_parent check (parent_comment_id <> id);

create index social_comments_thread_page_idx
  on public.social_comments(parent_comment_id, post_id, created_at desc, id desc);

create function pubmax_private.social_comment_root_visible(
  p_viewer uuid, p_post_id uuid, p_parent_comment_id uuid
) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.social_comments root
    where root.id = p_parent_comment_id and root.post_id = p_post_id
      and root.parent_comment_id is null and root.status = 'visible'
      and root.moderation_state = 'approved'
      and not public.social_interaction_blocked(p_viewer, root.author_profile_id)
  );
$$;

create function public.create_social_comment_reply(
  p_actor uuid, p_post_id uuid, p_parent_comment_id uuid, p_author_handle text,
  p_body text, p_idempotency_key_hash text, p_payload_digest text
) returns setof public.social_comments
language plpgsql security definer set search_path = ''
as $$
declare
  v_reply public.social_comments;
begin
  -- Keep the existing write order: live author, post, then comment rows.
  select * into v_reply from public.create_social_comment(
    p_actor, p_post_id, p_author_handle, p_body, p_idempotency_key_hash, p_payload_digest
  );

  perform 1 from public.social_comments where id = p_parent_comment_id and post_id = p_post_id for share;
  if not pubmax_private.social_comment_root_visible(p_actor, p_post_id, p_parent_comment_id) then
    raise exception 'comment not found';
  end if;
  if v_reply.parent_comment_id is not null and v_reply.parent_comment_id <> p_parent_comment_id then
    raise exception 'idempotency conflict';
  end if;

  update public.social_comments set parent_comment_id = p_parent_comment_id
    where id = v_reply.id and parent_comment_id is null
    returning * into v_reply;
  if not found then
    select * into v_reply from public.social_comments
      where author_profile_id = p_actor and idempotency_key_hash = p_idempotency_key_hash;
  end if;
  return next v_reply;
end;
$$;

create function public.read_social_comment_thread(
  p_viewer uuid, p_post_id uuid, p_before_created_at timestamptz, p_before_id uuid,
  p_limit integer, p_parent_comment_id uuid
) returns setof public.social_comments
language plpgsql stable security definer set search_path = ''
as $$
declare v_post public.social_posts;
begin
  if p_limit < 1 or p_limit > 51 or ((p_before_created_at is null) <> (p_before_id is null)) then raise exception 'invalid page'; end if;
  select * into v_post from public.social_posts where id = p_post_id;
  if v_post.id is null or not public.social_post_readable(v_post, p_viewer)
    or public.social_interaction_blocked(p_viewer, v_post.author_profile_id) then return; end if;
  if p_parent_comment_id is not null
    and not pubmax_private.social_comment_root_visible(p_viewer, p_post_id, p_parent_comment_id) then return; end if;

  return query select comment.* from public.social_comments comment
  where comment.post_id = p_post_id
    and comment.parent_comment_id is not distinct from p_parent_comment_id
    and comment.status = 'visible'
    and (comment.moderation_state = 'approved' or comment.author_profile_id = p_viewer)
    and not public.social_interaction_blocked(p_viewer, comment.author_profile_id)
    and (p_before_created_at is null or (comment.created_at, comment.id) < (p_before_created_at, p_before_id))
  order by comment.created_at desc, comment.id desc limit p_limit;
end;
$$;

create or replace function public.read_social_comments(
  p_viewer uuid, p_post_id uuid, p_before_created_at timestamptz, p_before_id uuid, p_limit integer
) returns setof public.social_comments
language sql stable security definer set search_path = ''
as $$
  select * from public.read_social_comment_thread(
    p_viewer, p_post_id, p_before_created_at, p_before_id, p_limit, null
  );
$$;

create function public.remove_social_comment(p_actor uuid, p_comment_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  -- Moderation takes the job lock before the comment row.
  delete from public.social_interaction_moderation_jobs job using public.social_comments comment
    where job.content_kind = 'comment' and job.content_id = p_comment_id
      and comment.id = p_comment_id and comment.author_profile_id = p_actor;
  update public.social_comments set status = 'removed', body = 'Removed', updated_at = now()
    where id = p_comment_id and author_profile_id = p_actor and status <> 'removed';
  if not found then
    return exists (select 1 from public.social_comments where id = p_comment_id and author_profile_id = p_actor);
  end if;
  return true;
end;
$$;

alter function public.report_social_content(uuid, text, uuid, text) set schema pubmax_private;

create function public.report_social_content(p_actor uuid, p_kind text, p_content_id uuid, p_reason text)
returns setof public.social_content_reports
language plpgsql security definer set search_path = ''
as $$
begin
  if p_kind = 'comment' and exists (
    select 1 from public.social_comments comment
    where comment.id = p_content_id and comment.parent_comment_id is not null
      and not pubmax_private.social_comment_root_visible(p_actor, comment.post_id, comment.parent_comment_id)
  ) then raise exception 'content not found'; end if;
  return query select * from pubmax_private.report_social_content(p_actor, p_kind, p_content_id, p_reason);
end;
$$;

revoke all on function pubmax_private.social_comment_root_visible(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.create_social_comment_reply(uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.read_social_comment_thread(uuid, uuid, timestamptz, uuid, integer, uuid) from public, anon, authenticated;
revoke all on function public.remove_social_comment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.report_social_content(uuid, text, uuid, text) from public, anon, authenticated;

grant execute on function public.create_social_comment_reply(uuid, uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.read_social_comment_thread(uuid, uuid, timestamptz, uuid, integer, uuid) to service_role;
grant execute on function public.remove_social_comment(uuid, uuid) to service_role;
grant execute on function public.report_social_content(uuid, text, uuid, text) to service_role;

commit;
