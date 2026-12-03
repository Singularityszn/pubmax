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

drop function if exists public.plan_push_account_web_targets(uuid);

create table public.plan_start_alerts (
  plan_id uuid primary key references public.plans(id) on delete cascade,
  content_hash text not null
);
alter table public.plan_start_alerts enable row level security;
revoke all on public.plan_start_alerts from public, anon, authenticated;
grant all on public.plan_start_alerts to service_role;

create function public.claim_plan_start_alert(p_plan_id uuid, p_content_hash text)
returns boolean
language sql volatile security definer set search_path = '' as $$
  with claimed as (
    insert into public.plan_start_alerts as a (plan_id, content_hash)
    values (p_plan_id, p_content_hash)
    on conflict (plan_id) do update set content_hash = excluded.content_hash
      where a.content_hash <> excluded.content_hash
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.claim_plan_start_alert(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_plan_start_alert(uuid, text) to service_role;

commit;
