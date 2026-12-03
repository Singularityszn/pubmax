begin;

drop function if exists public.claim_plan_start_alert(uuid, text);
drop table if exists public.plan_start_alerts;
drop function if exists public.account_push_targets(uuid[]);

create function public.plan_push_account_web_targets(p_user_id uuid)
returns table(token text) language sql security definer set search_path = ''
as $$
  select binding.token
    from public.plan_push_owners binding
    join auth.sessions session on session.id = binding.session_id
      and session.user_id = binding.user_id
      and (session.not_after is null or session.not_after > now())
    where binding.user_id = p_user_id and binding.platform = 'web' and binding.token is not null;
$$;

revoke all on function public.plan_push_account_web_targets(uuid) from public, anon, authenticated;
grant execute on function public.plan_push_account_web_targets(uuid) to service_role;

commit;
