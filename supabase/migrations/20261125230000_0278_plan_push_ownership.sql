begin;

create table public.plan_push_owners (
  token_hash text primary key,
  token text,
  platform text not null check (platform in ('ios', 'android', 'web')),
  user_id uuid references auth.users(id) on delete cascade,
  session_id uuid,
  sequence bigint not null check (sequence > 0),
  generation bigint not null default 0 check (generation >= 0),
  check ((user_id is null) = (session_id is null)),
  check ((user_id is null) = (token is null))
);
create index plan_push_owners_user_id_idx on public.plan_push_owners(user_id);
alter table public.plan_push_owners enable row level security;
revoke all on public.plan_push_owners from public, anon, authenticated;
grant all on public.plan_push_owners to service_role;

create table public.plan_push_session_generations (
  token_hash text not null references public.plan_push_owners(token_hash) on delete cascade,
  session_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  generation bigint not null,
  primary key (token_hash, session_id)
);
create index plan_push_session_generations_user_id_idx on public.plan_push_session_generations(user_id);
alter table public.plan_push_session_generations enable row level security;
revoke all on public.plan_push_session_generations from public, anon, authenticated;
grant all on public.plan_push_session_generations to service_role;

create function public.plan_push_write_owner(p_token_hash text, p_token text, p_platform text,
  p_user_id uuid, p_session_id uuid, p_expected_user_id uuid, p_sequence bigint, p_generation bigint,
  p_expected_session_id uuid, p_actor_user_id uuid, p_actor_session_id uuid)
returns table(applied boolean, generation bigint) language plpgsql security definer set search_path = '' as $$
declare current_row public.plan_push_owners%rowtype;
declare next_generation bigint;
declare pinned_generation bigint;
declare departed_user uuid;
declare departed_session uuid;
begin
  if p_sequence is null or p_sequence < 1 or p_token_hash !~ '^[0-9a-f]{64}$' then return query select false, null::bigint; return; end if;
  if p_user_id is not null and (p_generation is null or p_generation < 0 or not exists (
    select 1 from auth.sessions where id = p_session_id and user_id = p_user_id and (not_after is null or not_after > now())
  )) then return query select false, null::bigint; return; end if;
  if p_user_id is null and (p_expected_user_id is null or p_expected_session_id is null or not exists (
    select 1 from auth.sessions where id = p_actor_session_id and user_id = p_actor_user_id and (not_after is null or not_after > now())
  )) then return query select false, null::bigint; return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_token_hash, 0));
  if p_user_id is not null then
    select s.generation into pinned_generation from public.plan_push_session_generations s
      where s.token_hash = p_token_hash and s.session_id = p_session_id and s.user_id = p_user_id;
    if found and pinned_generation <> p_generation then return query select false, null::bigint; return; end if;
  end if;
  select * into current_row from public.plan_push_owners where token_hash = p_token_hash for update;
  if found then
    if (current_row.token is not null and current_row.token <> p_token) or current_row.sequence >= p_sequence
      or (p_user_id is null and current_row.user_id is not null and current_row.user_id is distinct from p_expected_user_id
        and (current_row.user_id is distinct from p_actor_user_id or current_row.session_id is distinct from p_actor_session_id))
      or (p_user_id is not null and current_row.generation <> p_generation)
      or (p_user_id is not null and current_row.user_id is not null and
        (current_row.user_id <> p_user_id or current_row.session_id <> p_session_id)) then
      return query select false, null::bigint; return;
    end if;
    departed_user := coalesce(current_row.user_id, p_expected_user_id);
    departed_session := coalesce(current_row.session_id, p_expected_session_id);
    next_generation := current_row.generation + case when p_user_id is null then 1 else 0 end;
    update public.plan_push_owners set token = case when p_user_id is null then null else p_token end,
      platform = p_platform, user_id = p_user_id, session_id = p_session_id,
      sequence = p_sequence, generation = next_generation where token_hash = p_token_hash;
  else
    if p_user_id is not null and p_generation <> 0 then return query select false, null::bigint; return; end if;
    departed_user := p_expected_user_id;
    departed_session := p_expected_session_id;
    next_generation := case when p_user_id is null then 1 else 0 end;
    insert into public.plan_push_owners(token_hash, token, platform, user_id, session_id, sequence, generation)
    values (p_token_hash, case when p_user_id is null then null else p_token end, p_platform, p_user_id, p_session_id, p_sequence, next_generation);
  end if;
  if p_user_id is not null then
    insert into public.plan_push_session_generations(token_hash, session_id, user_id, generation)
      values (p_token_hash, p_session_id, p_user_id, next_generation) on conflict do nothing;
  else
    insert into public.plan_push_session_generations(token_hash, session_id, user_id, generation)
      select p_token_hash, departed_session, departed_user, next_generation - 1
      from auth.users where id = departed_user for key share on conflict do nothing;
    if p_actor_user_id is not null then
      insert into public.plan_push_session_generations(token_hash, session_id, user_id, generation)
        values (p_token_hash, p_actor_session_id, p_actor_user_id, next_generation)
        on conflict (token_hash, session_id) do update set user_id = excluded.user_id, generation = excluded.generation
        where p_actor_user_id is distinct from departed_user or p_actor_session_id is distinct from departed_session
          or public.plan_push_session_generations.generation = next_generation - 1;
    end if;
  end if;
  return query select true, next_generation;
end;
$$;
revoke all on function public.plan_push_write_owner(text, text, text, uuid, uuid, uuid, bigint, bigint, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.plan_push_write_owner(text, text, text, uuid, uuid, uuid, bigint, bigint, uuid, uuid, uuid) to service_role;

create function public.plan_push_targets(p_plan_id uuid)
returns table(token text, platform text) language sql security definer set search_path = '' as $$
  select p.token, p.platform from public.plan_push_owners p
  join auth.sessions s on s.id = p.session_id and s.user_id = p.user_id and (s.not_after is null or s.not_after > now())
  where exists (select 1 from public.plan_crew_members m where m.plan_id = p_plan_id and m.user_id = p.user_id and m.membership_revoked_at is null);
$$;
revoke all on function public.plan_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.plan_push_targets(uuid) to service_role;

create table public.plan_push_claims (event_id text primary key);
alter table public.plan_push_claims enable row level security;
revoke all on public.plan_push_claims from public, anon, authenticated;
grant all on public.plan_push_claims to service_role;

commit;
