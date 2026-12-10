-- Owner consent is a revocable capability. Only the service-mediated route can use it.
begin;
create table public.add_link_invites (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '7 days'),
  revoked boolean not null default false,
  accepts integer not null default 0 check (accepts between 0 and 25)
);
create index add_link_invites_owner on public.add_link_invites(owner_id);
create index add_link_invites_user on public.add_link_invites(owner_user_id);
create table public.add_link_accepts (
  token_hash text not null references public.add_link_invites(token_hash) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (token_hash,user_id)
);
create index add_link_accepts_user on public.add_link_accepts(user_id);
alter table public.add_link_invites enable row level security;
alter table public.add_link_accepts enable row level security;
revoke all on public.add_link_invites, public.add_link_accepts from public, anon, authenticated;
grant select,insert,update,delete on public.add_link_invites, public.add_link_accepts to service_role;

-- Existing block triggers take social-account locks first. This final trigger also
-- covers legacy profiles that do not yet have a private_social_accounts row.
create function public._lock_add_link_pair(p_first uuid,p_second uuid)
returns void language sql security definer set search_path=''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'add-link:' || least(p_first,p_second)::text || ':' || greatest(p_first,p_second)::text,0));
$$;
create function public._lock_add_link_block()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  perform public._lock_add_link_pair(new.blocker_profile_id,new.blocked_profile_id);
  return new;
end;
$$;
create trigger zz_add_link_block_lock before insert or update on public.social_blocks
for each row execute function public._lock_add_link_block();
revoke all on function public._lock_add_link_pair(uuid,uuid),public._lock_add_link_block() from public,anon,authenticated;

create function public.write_add_link_invite(p_user uuid,p_target text,p_action text,p_hash text)
returns text language plpgsql security definer set search_path=''
as $$
declare
  actor public.profiles%rowtype;
  owner public.profiles%rowtype;
  invite public.add_link_invites%rowtype;
begin
  if p_action is null or p_action not in ('create','revoke','revoke_all','accept')
    or (p_action<>'revoke_all' and (p_hash is null or p_hash !~ '^[a-f0-9]{64}$')) then return 'unavailable'; end if;
  select * into actor from public.profiles where user_id=p_user and tombstoned_at is null;
  select * into owner from public.profiles where handle=p_target and tombstoned_at is null;
  if actor.id is null or owner.user_id is null then return 'unavailable'; end if;
  -- Match the existing block/account-deletion lock order: auth rows, then social accounts.
  perform 1 from auth.users where id in (actor.user_id,owner.user_id) order by id for key share;
  perform public._lock_social_participant_accounts(array(
    select id from public.private_social_accounts where profile_id in (actor.id,owner.id)
  ));
  perform public._lock_add_link_pair(actor.id,owner.id);
  -- Ownership can change while a request waits for the locks.
  if not exists(select 1 from public.profiles where id=actor.id and user_id=p_user and tombstoned_at is null)
    or not exists(select 1 from public.profiles where id=owner.id and user_id=owner.user_id and tombstoned_at is null)
    or exists(select 1 from public.public_withdrawn_profiles() where profile_id in (actor.id,owner.id))
    or public.social_relationship_between_profiles(actor.id,owner.id)='blocked'
    then return 'unavailable'; end if;
  if p_action in ('create','revoke','revoke_all') then
    if actor.id<>owner.id then return 'unavailable'; end if;
    if p_action='create' then
      insert into public.add_link_invites(token_hash,owner_id,owner_user_id)
        values(p_hash,owner.id,p_user);
    elsif p_action='revoke_all' then
      update public.add_link_invites set revoked=true
        where owner_id=actor.id and owner_user_id=p_user and not revoked;
    else
      update public.add_link_invites set revoked=true where token_hash=p_hash and owner_id=actor.id;
    end if;
    return 'ok';
  end if;
  if actor.id=owner.id then return 'fallback'; end if;
  select * into invite from public.add_link_invites where token_hash=p_hash for update;
  if invite.owner_id is distinct from owner.id or invite.owner_user_id is distinct from owner.user_id
    then return 'fallback'; end if;
  -- A retried accept cannot recreate a follow that either person subsequently removed.
  if exists(select 1 from public.add_link_accepts where token_hash=p_hash and user_id=p_user)
    then return 'already'; end if;
  if invite.revoked or invite.expires_at<=clock_timestamp() or invite.accepts>=25 then return 'fallback'; end if;
  insert into public.follows(follower_id,followee_id)
    values(actor.id,owner.id),(owner.id,actor.id) on conflict do nothing;
  insert into public.add_link_accepts(token_hash,user_id) values(p_hash,p_user);
  update public.add_link_invites set accepts=accepts+1 where token_hash=p_hash;
  return 'accepted';
end;
$$;
revoke all on function public.write_add_link_invite(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.write_add_link_invite(uuid,text,text,text) to service_role;
commit;
