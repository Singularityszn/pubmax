alter table public.social_crews
  add column chat_link text check (char_length(chat_link) <= 2048 and chat_link like 'https://%'),
  add column chat_link_revision integer not null default 0 check (chat_link_revision >= 0);

create function public.read_social_crew_chat_link(
  p_viewer_account_id uuid, p_viewer_profile_id uuid, p_crew_id uuid
) returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('url', crew.chat_link, 'revision', crew.chat_link_revision)
  from public.social_crews crew
  where crew.id = p_crew_id
    and public.read_social_crew_snapshot(p_viewer_account_id, p_viewer_profile_id, p_crew_id)->>'kind' = 'member';
$$;

create function public.set_social_crew_chat_link(
  p_actor_account_id uuid, p_actor_profile_id uuid, p_crew_id uuid,
  p_link text, p_expected_revision integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_link text;
  v_revision integer;
begin
  select chat_link, chat_link_revision into v_link, v_revision
  from public.social_crews where id = p_crew_id and owner_account_id = p_actor_account_id
  for update;

  if not found
    or public._social_crew_member_role(p_crew_id, p_actor_account_id) is distinct from 'owner'
    or not exists (
      select 1 from public.private_social_accounts
      where id = p_actor_account_id and profile_id = p_actor_profile_id
        and ownership_state = 'active' and supabase_user_id is not null
    )
  then
    return pg_catalog.jsonb_build_object('code', 'not_found');
  end if;

  if p_expected_revision is null or p_expected_revision < 0
    or (p_link is not null and (char_length(p_link) > 2048 or p_link not like 'https://%'))
  then
    return pg_catalog.jsonb_build_object('code', 'invalid');
  end if;

  if v_link is not distinct from p_link then
    return pg_catalog.jsonb_build_object('url', v_link, 'revision', v_revision);
  end if;
  if v_revision <> p_expected_revision then
    return pg_catalog.jsonb_build_object('code', 'conflict');
  end if;

  update public.social_crews
  set chat_link = p_link, chat_link_revision = v_revision + 1
  where id = p_crew_id
  returning chat_link_revision into v_revision;

  return pg_catalog.jsonb_build_object('url', p_link, 'revision', v_revision);
end;
$$;

revoke all on function public.read_social_crew_chat_link(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_social_crew_chat_link(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.read_social_crew_chat_link(uuid, uuid, uuid) to service_role;
grant execute on function public.set_social_crew_chat_link(uuid, uuid, uuid, text, integer) to service_role;
