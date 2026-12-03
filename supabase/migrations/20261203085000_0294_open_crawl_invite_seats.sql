-- Going replies keep a named Plan seat when the host opens the crawl.
-- A seat holder who signs in takes that seat without a request to the host.
-- The host can remove a reserved seat to free its place.
-- Opening still rotates every Plan seat token. The pre-open token hash of a
-- reserved seat is kept privately and proves only that seat's claim.
begin;

create table pubmax_private.open_crawl_seat_tokens (
  seat_id uuid primary key references public.plan_crew_members(id) on delete cascade,
  token_hash text not null
);
revoke all on table pubmax_private.open_crawl_seat_tokens from public,anon,authenticated,service_role;

create function pubmax_private.open_crawl_invite_seats(p_crew uuid)
returns table (id uuid, name text, user_id uuid, joined_at timestamptz)
language sql stable set search_path=''
as $$
  select seat.id,seat.name,seat.user_id,seat.joined_at
  from public.social_crews crew
  join public.plan_crew_members seat on seat.plan_id=crew.plan_id
  where crew.id=p_crew and crew.meeting_venue_id is not null
    and seat.membership_revoked_at is null
    and exists (
      select 1 from public.plan_invite_rsvps rsvp
      where rsvp.plan_id=seat.plan_id and rsvp.member_id=seat.id and rsvp.status='going'
    )
    and not exists (
      select 1 from public.social_crew_members member
      where member.crew_id=crew.id and member.plan_member_id=seat.id
    );
$$;

create function pubmax_private.crawl_occupied_places(p_crew uuid)
returns integer language sql stable set search_path=''
as $$
  select (select count(*) from public.social_crew_members
          where crew_id=p_crew and state='active')
       + (select count(*) from pubmax_private.open_crawl_invite_seats(p_crew));
$$;

alter function public._activate_social_crew_member(uuid,uuid) set schema pubmax_private;

create function public._activate_social_crew_member(p_crew uuid,p_account uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare v_capacity integer; v_seat uuid; v_member uuid;
begin
  select coalesce(capacity,20) into v_capacity from public.social_crews where id=p_crew for update;
  select seat.id into v_seat
  from public.plan_crew_members seat
  where seat.membership_revoked_at is null and seat.id=(
    select reserved.id from pubmax_private.open_crawl_invite_seats(p_crew) reserved
    join public.private_social_accounts account
      on account.supabase_user_id=reserved.user_id and account.ownership_state='active'
    where account.id=p_account)
  for update;
  if v_seat is null then
    if pubmax_private.crawl_occupied_places(p_crew)>=v_capacity and not exists (
      select 1 from public.social_crew_members
      where crew_id=p_crew and social_account_id=p_account and state='active'
    ) then
      return null;
    end if;
  elsif not exists (
    select 1 from public.social_crew_members where crew_id=p_crew and social_account_id=p_account
  ) then
    update public.plan_crew_members
    set social_account_id=p_account,status='in',can_collaborate=true,updated_at=now()
    where id=v_seat;
    insert into public.social_crew_members(crew_id,social_account_id,plan_member_id,role,state)
    values(p_crew,p_account,v_seat,'member','active') returning id into v_member;
    update public.social_crews set authority_revision=authority_revision+1,updated_at=now() where id=p_crew;
    return v_member;
  end if;
  return pubmax_private._activate_social_crew_member(p_crew,p_account);
end;
$$;

alter function public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text)
  set schema pubmax_private;

create function public.open_social_crew_with_plan_atomic(
  p_actor_account_id uuid,p_plan_id uuid,p_host_token_hash text,
  p_capacity integer,p_meeting_venue_id text,p_description text,
  p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_response jsonb; v_going integer; v_seats jsonb;
begin
  begin
    perform 1 from public.plans where id=p_plan_id for update;
    select jsonb_agg(jsonb_build_object('id',id,'token_hash',token_hash)) into v_seats
    from public.plan_crew_members where plan_id=p_plan_id;
    v_response:=pubmax_private.open_social_crew_with_plan_atomic(
      p_actor_account_id,p_plan_id,p_host_token_hash,p_capacity,p_meeting_venue_id,p_description,
      p_idempotency_key,p_payload_digest
    );
    if coalesce((v_response->>'ok')::boolean,false) and v_response->>'code' is distinct from 'replayed' then
      v_going:=pubmax_private.crawl_occupied_places((v_response->>'crew_id')::uuid);
      if v_going>p_capacity then raise exception using errcode='PM409'; end if;
      insert into pubmax_private.open_crawl_seat_tokens(seat_id,token_hash)
      select reserved.id,seat.token_hash
      from pubmax_private.open_crawl_invite_seats((v_response->>'crew_id')::uuid) reserved
      join jsonb_to_recordset(v_seats) as seat(id uuid,token_hash text) on seat.id=reserved.id;
    end if;
  exception when sqlstate 'PM409' then
    return jsonb_build_object('ok',false,'code','too_many_going','going',v_going);
  end;
  return v_response;
end;
$$;

create function public.open_crawl_seat_for_token(p_plan_id uuid,p_token_hash text)
returns uuid language sql stable security definer set search_path=''
as $$
  select reserved.id
  from public.social_crews crew
  cross join lateral pubmax_private.open_crawl_invite_seats(crew.id) reserved
  join pubmax_private.open_crawl_seat_tokens token on token.seat_id=reserved.id
  where crew.plan_id=p_plan_id and token.token_hash=p_token_hash;
$$;

alter function public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid)
  set schema pubmax_private;

create function public.request_social_crew_join_with_invite_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_action text,p_idempotency_key text,p_payload_digest text,
  p_share text,p_invitation_id uuid
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_replay jsonb; v_owner uuid; v_member uuid;
begin
  v_replay:=public._social_crew_begin_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  select owner_account_id into v_owner from public.social_crews where id=p_crew_id for update;
  if p_action is distinct from 'pending'
    or not exists(
      select 1 from pubmax_private.open_crawl_invite_seats(p_crew_id) seat
      join public.private_social_accounts account on account.supabase_user_id=seat.user_id
      where account.id=p_actor_account_id)
    or public._social_crew_admission_refused(p_crew_id,p_actor_account_id)
    or public._crawl_join_host_hidden(p_actor_account_id,v_owner)
    or coalesce(public._social_crew_plan_expiry(p_crew_id)<=now(),true) then
    return pubmax_private.request_social_crew_join_with_invite_atomic(
      p_actor_account_id,p_crew_id,p_action,p_idempotency_key,p_payload_digest,p_share,p_invitation_id);
  end if;
  v_member:=public._activate_social_crew_member(p_crew_id,p_actor_account_id);
  if v_member is null then
    return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'full');
  end if;
  return public._social_crew_finish_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,
    jsonb_build_object('ok',true,'code','accepted','member_id',v_member));
end;
$$;

alter function public.claim_plan_membership(uuid,uuid,uuid) set schema pubmax_private;

create function public.claim_plan_membership(p_plan_id uuid,p_member_id uuid,p_user_id uuid)
returns text language plpgsql security definer set search_path=''
as $$
declare v_crew uuid; v_owner uuid; v_seat_user uuid; v_account uuid; v_linked boolean:=false;
begin
  select crew.id,crew.owner_account_id into v_crew,v_owner
  from public.social_crews crew
  where crew.plan_id=p_plan_id
    and exists(select 1 from pubmax_private.open_crawl_invite_seats(crew.id) seat where seat.id=p_member_id)
  for update;
  if not found then
    return pubmax_private.claim_plan_membership(p_plan_id,p_member_id,p_user_id);
  end if;
  select user_id into v_seat_user from public.plan_crew_members where id=p_member_id for update;
  if v_seat_user is distinct from p_user_id then
    if v_seat_user is not null or exists(
      select 1 from public.plan_crew_members other
      where other.plan_id=p_plan_id and other.user_id=p_user_id and other.membership_revoked_at is null
    ) then
      return 'conflict';
    end if;
    update public.plan_crew_members set user_id=p_user_id,updated_at=now() where id=p_member_id;
    v_linked:=true;
  end if;
  select id into v_account from public.private_social_accounts
  where supabase_user_id=p_user_id and ownership_state='active';
  if v_account is not null
    and not public._social_crew_admission_refused(v_crew,v_account)
    and not public._crawl_join_host_hidden(v_account,v_owner)
    and coalesce(public._social_crew_plan_expiry(v_crew)>now(),false) then
    if public._activate_social_crew_member(v_crew,v_account) is not null then
      return 'claimed';
    end if;
  end if;
  return case when v_linked then 'claimed' else 'already_claimed' end;
end;
$$;

alter function public.remove_social_crew_member_atomic(uuid,uuid,uuid,text,text) set schema pubmax_private;

create function public.remove_social_crew_member_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_target_member_id uuid,p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_replay jsonb; v_role text;
begin
  if not exists(select 1 from pubmax_private.open_crawl_invite_seats(p_crew_id) seat where seat.id=p_target_member_id) then
    return pubmax_private.remove_social_crew_member_atomic(
      p_actor_account_id,p_crew_id,p_target_member_id,p_idempotency_key,p_payload_digest);
  end if;
  v_replay:=public._social_crew_begin_write(p_actor_account_id,'remove-member',p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  perform 1 from public.social_crews where id=p_crew_id for update;
  v_role:=public._social_crew_member_role(p_crew_id,p_actor_account_id);
  if v_role is null or v_role not in ('owner','cohost')
    or not exists(select 1 from pubmax_private.open_crawl_invite_seats(p_crew_id) seat where seat.id=p_target_member_id) then
    return public._social_crew_fail_write(p_actor_account_id,'remove-member',p_idempotency_key,p_payload_digest,'not_found');
  end if;
  update public.plan_crew_members
  set membership_revoked_at=now(),token_hash=encode(extensions.gen_random_bytes(32),'hex'),updated_at=now()
  where id=p_target_member_id;
  update public.social_crews set authority_revision=authority_revision+1,updated_at=now() where id=p_crew_id;
  return public._social_crew_finish_write(p_actor_account_id,'remove-member',p_idempotency_key,p_payload_digest,
    jsonb_build_object('ok',true,'code','removed','member_id',p_target_member_id));
end;
$$;

create or replace function public.update_crawl_admission_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_accepts_requests boolean,p_capacity integer,
  p_expected_authority_revision integer,p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_replay jsonb; v_revision integer; v_going integer; v_response jsonb;
begin
  v_replay:=public._social_crew_begin_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  select authority_revision into v_revision from public.social_crews where id=p_crew_id for update;
  if public._social_crew_member_role(p_crew_id,p_actor_account_id) is distinct from 'owner' then
    return public._social_crew_fail_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,'not_found');
  end if;
  if p_accepts_requests is null or p_capacity is null or p_capacity not between 4 and 20 then
    return public._social_crew_fail_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,'invalid');
  end if;
  if v_revision is distinct from p_expected_authority_revision then
    return public._social_crew_fail_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,'conflict');
  end if;
  v_going:=pubmax_private.crawl_occupied_places(p_crew_id);
  if p_capacity<v_going then
    return public._social_crew_finish_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,
      jsonb_build_object('ok',false,'code','too_many_going','going',v_going));
  end if;
  update public.social_crews
  set accepts_join_requests=p_accepts_requests,capacity=p_capacity,
      authority_revision=authority_revision+1,updated_at=now()
  where id=p_crew_id returning authority_revision into v_revision;
  v_response:=jsonb_build_object('ok',true,'code','updated','authority_revision',v_revision);
  return public._social_crew_finish_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,v_response);
end;
$$;

alter function public.read_social_crew_snapshot(uuid,uuid,uuid) set schema pubmax_private;
alter function public.read_social_crew_share_card(uuid) set schema pubmax_private;
alter function public.list_open_plan_crawls(timestamptz,timestamptz,integer) set schema pubmax_private;
alter function public.list_open_social_crews(timestamptz,timestamptz,text,integer) set schema pubmax_private;

create function public.read_social_crew_snapshot(
  p_viewer_account_id uuid,p_viewer_profile_id uuid,p_crew_id uuid
) returns jsonb language sql stable security definer set search_path=''
as $$
  select case
    when snapshot->>'kind'='member' then snapshot || jsonb_build_object(
      'occupiedPlaces',pubmax_private.crawl_occupied_places(p_crew_id),
      'inviteGuests',(
        select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',case
          when snapshot->>'ownerRelationship'='self' then name else split_part(btrim(name),' ',1) end
        ) order by joined_at,id),'[]'::jsonb)
        from pubmax_private.open_crawl_invite_seats(p_crew_id)
      )
    )
    when snapshot->'preview' ? 'memberCount' then jsonb_set(snapshot,'{preview,memberCount}',
      to_jsonb(pubmax_private.crawl_occupied_places(p_crew_id)))
    else snapshot end
  from pubmax_private.read_social_crew_snapshot(p_viewer_account_id,p_viewer_profile_id,p_crew_id) snapshot;
$$;

create function pubmax_private.with_crawl_occupied_places(crawl jsonb)
returns jsonb language sql stable strict set search_path=''
as $$
  select jsonb_set(crawl,'{memberCount}',
    to_jsonb(pubmax_private.crawl_occupied_places((crawl->>'crewId')::uuid)));
$$;

create function public.read_social_crew_share_card(p_crew_id uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select pubmax_private.with_crawl_occupied_places(pubmax_private.read_social_crew_share_card(p_crew_id));
$$;

create function public.list_open_plan_crawls(p_from timestamptz,p_until timestamptz,p_limit integer)
returns jsonb language sql stable security definer set search_path=''
as $$
  select coalesce(jsonb_agg(pubmax_private.with_crawl_occupied_places(crawl) order by position),'[]'::jsonb)
  from jsonb_array_elements(pubmax_private.list_open_plan_crawls(p_from,p_until,p_limit))
    with ordinality as item(crawl,position);
$$;

create function public.list_open_social_crews(p_from timestamptz,p_until timestamptz,p_city text,p_limit integer)
returns jsonb language sql stable security definer set search_path=''
as $$
  select coalesce(jsonb_agg(pubmax_private.with_crawl_occupied_places(crawl) order by position),'[]'::jsonb)
  from jsonb_array_elements(pubmax_private.list_open_social_crews(p_from,p_until,p_city,p_limit))
    with ordinality as item(crawl,position);
$$;

revoke all on function pubmax_private.open_crawl_invite_seats(uuid),
  pubmax_private.crawl_occupied_places(uuid),pubmax_private.with_crawl_occupied_places(jsonb),
  public._activate_social_crew_member(uuid,uuid)
  from public,anon,authenticated,service_role;

revoke all on function
  public.open_crawl_seat_for_token(uuid,text),
  public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text),
  public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid),
  public.claim_plan_membership(uuid,uuid,uuid),
  public.remove_social_crew_member_atomic(uuid,uuid,uuid,text,text),
  public.read_social_crew_snapshot(uuid,uuid,uuid),public.read_social_crew_share_card(uuid),
  public.list_open_plan_crawls(timestamptz,timestamptz,integer),
  public.list_open_social_crews(timestamptz,timestamptz,text,integer)
  from public,anon,authenticated;
grant execute on function
  public.open_crawl_seat_for_token(uuid,text),
  public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text),
  public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid),
  public.claim_plan_membership(uuid,uuid,uuid),
  public.remove_social_crew_member_atomic(uuid,uuid,uuid,text,text),
  public.read_social_crew_snapshot(uuid,uuid,uuid),public.read_social_crew_share_card(uuid),
  public.list_open_plan_crawls(timestamptz,timestamptz,integer),
  public.list_open_social_crews(timestamptz,timestamptz,text,integer)
  to service_role;

commit;
