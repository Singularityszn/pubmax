begin;

alter table public.notifications
  drop constraint notifications_kind_chk,
  add constraint notifications_kind_chk
    check (kind in (
      'follow', 'reaction', 'comment', 'crawl_save',
      'crew_join_request', 'crew_join_accepted', 'plan_updated'
    ));

create function public.plan_alert_targets(p_user_ids uuid[], p_plan_id uuid)
returns table(token text, platform text)
language sql stable security definer set search_path = '' as $$
  select p.token, p.platform
  from public.plan_push_owners p
  join auth.sessions s on s.id = p.session_id and s.user_id = p.user_id
    and (s.not_after is null or s.not_after > now())
  where p.user_id = any(p_user_ids)
    and (p_plan_id is null or exists (
      select 1 from public.plan_crew_members m
      where m.plan_id = p_plan_id and m.user_id = p.user_id
        and m.membership_revoked_at is null
    ));
$$;

revoke all on function public.plan_alert_targets(uuid[], uuid) from public, anon, authenticated;
grant execute on function public.plan_alert_targets(uuid[], uuid) to service_role;

commit;
