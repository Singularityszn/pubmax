-- Rollback removes reply text and thread links. Existing top-level comments
-- and author removals survive. Hidden replies must stay hidden in the old feed.
begin;

drop function public.report_social_content(uuid, text, uuid, text);
alter function pubmax_private.report_social_content(uuid, text, uuid, text) set schema public;

create or replace function public.read_social_comments(
  p_viewer uuid, p_post_id uuid, p_before_created_at timestamptz, p_before_id uuid, p_limit integer
) returns setof public.social_comments
language plpgsql stable security definer set search_path = public
as $$
declare v_post public.social_posts;
begin
  if p_limit < 1 or p_limit > 51 or ((p_before_created_at is null) <> (p_before_id is null)) then raise exception 'invalid page'; end if;
  select * into v_post from public.social_posts where id = p_post_id;
  if v_post.id is null or not public.social_post_readable(v_post, p_viewer) or public.social_interaction_blocked(p_viewer, v_post.author_profile_id) then return; end if;
  return query select comment.* from public.social_comments comment
  where comment.post_id = p_post_id and comment.status = 'visible' and comment.moderation_state = 'approved'
    and not public.social_interaction_blocked(p_viewer, comment.author_profile_id)
    and (p_before_created_at is null or (comment.created_at, comment.id) < (p_before_created_at, p_before_id))
  order by comment.created_at desc, comment.id desc limit p_limit;
end;
$$;

delete from public.social_interaction_moderation_jobs job using public.social_comments reply
  where job.content_kind = 'comment' and job.content_id = reply.id and reply.parent_comment_id is not null;
update public.social_comments set status = 'removed', body = 'Removed', updated_at = now()
  where parent_comment_id is not null;
drop function public.remove_social_comment(uuid, uuid);
drop function public.read_social_comment_thread(uuid, uuid, timestamptz, uuid, integer, uuid);
drop function public.create_social_comment_reply(uuid, uuid, uuid, text, text, text, text);
drop function pubmax_private.social_comment_root_visible(uuid, uuid, uuid);

alter table public.social_comments drop column parent_comment_id;

commit;
