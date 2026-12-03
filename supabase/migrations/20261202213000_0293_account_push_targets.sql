begin;

create function public.account_push_targets(p_user_ids uuid[])
returns table(token text, platform text)
language sql stable security definer set search_path = '' as $$
  select p.token, p.platform
  from public.plan_push_owners p
  join auth.sessions s on s.id = p.session_id and s.user_id = p.user_id
    and (s.not_after is null or s.not_after > now())
  where p.user_id = any(p_user_ids);
$$;

revoke all on function public.account_push_targets(uuid[]) from public, anon, authenticated;
grant execute on function public.account_push_targets(uuid[]) to service_role;

commit;
