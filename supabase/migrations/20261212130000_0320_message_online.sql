begin;

create table public.message_online_status (
  user_id uuid primary key references auth.users(id) on delete cascade,
  show_online boolean not null default true,
  last_seen_at timestamptz
);

alter table public.message_online_status enable row level security;
revoke all on public.message_online_status from public, anon, authenticated;
grant select, insert, update, delete on public.message_online_status to service_role;

create function public.message_online_beat(p_user_id uuid)
returns void language sql set search_path = '' as $$
  insert into public.message_online_status (user_id, last_seen_at)
  values (p_user_id, statement_timestamp())
  on conflict (user_id) do update set last_seen_at = excluded.last_seen_at
  where public.message_online_status.last_seen_at is null
     or public.message_online_status.last_seen_at <= excluded.last_seen_at - interval '20 seconds';
$$;

create function public.message_online_set_visible(p_user_id uuid, p_visible boolean)
returns void language sql set search_path = '' as $$
  insert into public.message_online_status (user_id, show_online)
  values (p_user_id, p_visible)
  on conflict (user_id) do update set show_online = excluded.show_online;
$$;

revoke all on function public.message_online_beat(uuid) from public, anon, authenticated;
revoke all on function public.message_online_set_visible(uuid, boolean) from public, anon, authenticated;
grant execute on function public.message_online_beat(uuid) to service_role;
grant execute on function public.message_online_set_visible(uuid, boolean) to service_role;

create index message_online_sent_idx
  on public.messages (conversation_id, sender_handle, visibility_sequence)
  where unsent_at is null;

create function public.message_online_read(p_user_id uuid)
returns table(handle text)
language sql stable set search_path = '' as $$
  select distinct peer.handle
  from public.profiles viewer
  join public.conversations chat
    on chat.kind = 'direct' and viewer.handle in (chat.handle_a, chat.handle_b)
  join public.profiles peer
    on peer.handle = case when chat.handle_a = viewer.handle then chat.handle_b else chat.handle_a end
  join public.message_online_status peer_status on peer_status.user_id = peer.user_id
  left join public.message_online_status viewer_status on viewer_status.user_id = viewer.user_id
  left join public.conversation_deletions viewer_deleted
    on viewer_deleted.conversation_id = chat.id and viewer_deleted.handle = viewer.handle
  left join public.conversation_deletions peer_deleted
    on peer_deleted.conversation_id = chat.id and peer_deleted.handle = peer.handle
  where viewer.user_id = p_user_id
    and viewer.tombstoned_at is null and peer.tombstoned_at is null
    and coalesce(viewer_status.show_online, true) and peer_status.show_online
    and peer_status.last_seen_at > statement_timestamp() - interval '75 seconds'
    and not exists (select 1 from public.public_withdrawn_profiles() withdrawn where withdrawn.profile_id in (viewer.id, peer.id))
    and not exists (select 1 from public.social_blocks block where
      (block.blocker_profile_id = viewer.id and block.blocked_profile_id = peer.id) or
      (block.blocker_profile_id = peer.id and block.blocked_profile_id = viewer.id))
    and exists (select 1 from public.messages sent where sent.conversation_id = chat.id
      and sent.sender_handle = viewer.handle and sent.unsent_at is null
      and sent.visibility_sequence > greatest(coalesce(viewer_deleted.deleted_sequence, 0), coalesce(peer_deleted.deleted_sequence, 0)))
    and exists (select 1 from public.messages sent where sent.conversation_id = chat.id
      and sent.sender_handle = peer.handle and sent.unsent_at is null
      and sent.visibility_sequence > greatest(coalesce(viewer_deleted.deleted_sequence, 0), coalesce(peer_deleted.deleted_sequence, 0)));
$$;
revoke all on function public.message_online_read(uuid) from public, anon, authenticated;
grant execute on function public.message_online_read(uuid) to service_role;

create function pubmax_private.delete_message_online_before_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.message_online_status where user_id = old.id;
  return old;
end;
$$;
revoke all on function pubmax_private.delete_message_online_before_archive() from public, anon, authenticated, service_role;
create trigger aaa_message_online_delete
  before delete on auth.users
  for each row execute function pubmax_private.delete_message_online_before_archive();

commit;
