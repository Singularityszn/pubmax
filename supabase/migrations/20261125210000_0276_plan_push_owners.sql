begin;

alter table public.push_tokens
  add column owner_profile_id uuid references public.profiles(id) on delete set null,
  add column owner_session_id uuid;

create index push_tokens_owner_profile_idx on public.push_tokens(owner_profile_id);

create function public.plan_push_targets(p_plan_id uuid)
returns table (token text, platform text)
language sql stable security definer set search_path = '' as $$
  select t.token, t.platform
  from public.push_tokens t
  join public.profiles p on p.id = t.owner_profile_id
  join auth.users u on u.id = p.user_id
  where p.tombstoned_at is null
    and (u.banned_until is null or u.banned_until <= now())
    and public.message_notification_session_active(p.user_id, t.owner_session_id)
    and exists (
      select 1 from public.plan_crew_members m
      where m.plan_id = p_plan_id and m.user_id = p.user_id
        and m.membership_revoked_at is null
    )
  order by t.token;
$$;

revoke all on function public.plan_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.plan_push_targets(uuid) to service_role;

commit;
