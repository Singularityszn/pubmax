begin;

alter table public.conversations
  add column group_photo_generation uuid,
  add constraint conversations_group_photo_chk
    check (kind = 'group' or group_photo_generation is null);

alter table public.messages add column group_event boolean not null default false;

create policy conversations_group_photo_member
  on public.conversations as restrictive for select to authenticated
  using (group_photo_generation is null or pubmax_private.rls_is_conversation_participant(id));

create policy messages_group_event_member
  on public.messages as restrictive for select to authenticated
  using (not group_event or pubmax_private.rls_is_conversation_participant(conversation_id));

create function public.update_group_chat_details(
  p_conversation_id uuid,
  p_handle text,
  p_title text,
  p_update_photo boolean,
  p_photo_generation uuid
)
returns table(event jsonb, previous_photo_generation uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_group public.conversations%rowtype;
  saved_event public.messages%rowtype;
  action_line text;
  author_profiles uuid[];
  author_profile uuid;
begin
  if p_update_photo is null
    or (p_update_photo and p_title is not null)
    or (not p_update_photo and (p_title is null or p_photo_generation is not null))
  then
    raise exception 'Invalid group details change' using errcode = '22023';
  end if;

  -- The message guards take author locks that deletion and handle rename
  -- already hold when they update a seat. Take those locks before the seat.
  select array_agg(author.id order by author.id) into author_profiles
    from (
      select p.id from public.profiles p where lower(p.handle) = lower(p_handle)
      union
      select a.profile_id from public.profile_handle_aliases a where lower(a.handle) = lower(p_handle)
    ) author;
  foreach author_profile in array coalesce(author_profiles, array[]::uuid[]) loop
    perform public._lock_live_author(author_profile);
  end loop;
  perform p.id from public.profiles p where p.id = any(author_profiles) order by p.id for share;

  perform 1 from public.conversation_members
    where conversation_id = p_conversation_id and handle = p_handle and left_at is null
    for update;
  if not found then return; end if;

  -- Message inserts take the sequence counter before the conversation lock.
  perform 1 from public.conversations where id = p_conversation_id and kind = 'group';
  if not found then return; end if;
  insert into pubmax_private.message_visibility_counters (conversation_id, last_sequence)
    values (p_conversation_id, 0) on conflict do nothing;
  perform 1 from pubmax_private.message_visibility_counters
    where conversation_id = p_conversation_id for update;

  select * into current_group from public.conversations
    where id = p_conversation_id and kind = 'group' for update;
  if not found then return; end if;

  if p_update_photo then
    if current_group.group_photo_generation is not distinct from p_photo_generation then
      return query select null::jsonb, null::uuid;
      return;
    end if;
    update public.conversations set group_photo_generation = p_photo_generation
      where id = p_conversation_id;
    action_line := case when p_photo_generation is null then 'removed the group photo.'
      else 'changed the group photo.' end;
  else
    if current_group.title = p_title then
      return query select null::jsonb, null::uuid;
      return;
    end if;
    update public.conversations set title = p_title where id = p_conversation_id;
    action_line := 'renamed the group to “' || p_title || '”.';
  end if;

  insert into public.messages (conversation_id, sender_handle, body, group_event)
    values (p_conversation_id, p_handle, action_line, true)
    returning * into saved_event;
  return query select to_jsonb(saved_event),
    case when p_update_photo then current_group.group_photo_generation else null end;
end;
$$;

revoke all on function public.update_group_chat_details(uuid, text, text, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.update_group_chat_details(uuid, text, text, boolean, uuid)
  to service_role;

commit;
