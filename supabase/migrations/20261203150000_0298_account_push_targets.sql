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

create function public.plan_push_permitted_targets(p_plan_id uuid, p_user_ids uuid[])
returns table(token text, platform text)
language sql stable security definer set search_path = '' as $$
  select p.token, p.platform
  from public.plan_push_owners p
  join auth.sessions s on s.id = p.session_id and s.user_id = p.user_id
    and (s.not_after is null or s.not_after > now())
  where p.user_id = any(p_user_ids)
    and exists (select 1 from public.plan_crew_members m
      where m.plan_id = p_plan_id and m.user_id = p.user_id and m.membership_revoked_at is null);
$$;
revoke all on function public.plan_push_permitted_targets(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.plan_push_permitted_targets(uuid, uuid[]) to service_role;

create table public.plan_start_alerts (
  plan_id uuid primary key references public.plans(id) on delete cascade,
  content_hash text not null
);
alter table public.plan_start_alerts enable row level security;
revoke all on public.plan_start_alerts from public, anon, authenticated;
grant all on public.plan_start_alerts to service_role;

create function public.claim_plan_start_alert(p_plan_id uuid, p_content_hash text, p_venue_id text, p_start_time timestamptz)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  claimed_count integer;
begin
  perform 1 from public.plans p where p.id = p_plan_id and p.start_time = p_start_time for update;
  if not found or (select s.venue_id from public.plan_stops s where s.plan_id = p_plan_id order by s.position, s.venue_id limit 1) is distinct from p_venue_id then
    return false;
  end if;
  insert into public.plan_start_alerts as a (plan_id, content_hash)
  values (p_plan_id, p_content_hash)
  on conflict (plan_id) do update set content_hash = excluded.content_hash
    where a.content_hash <> excluded.content_hash;
  get diagnostics claimed_count = row_count;
  return claimed_count = 1;
end;
$$;

revoke all on function public.claim_plan_start_alert(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_plan_start_alert(uuid, text, text, timestamptz) to service_role;

commit;
