-- Crawl admission remains on the Crew queue and its Plan seats.
begin;

alter table public.social_crews add column accepts_join_requests boolean not null default true;
alter table public.social_crew_join_requests add column used_invite boolean not null default false;
alter table public.social_crews drop constraint social_crews_open_crawl_shape_check,
  add constraint social_crews_open_crawl_shape_check check (
    (meeting_venue_id is null and description is null)
    or (capacity is not null and meeting_venue_id is not null and description is not null)
  );

create function public._crawl_join_host_hidden(p_viewer uuid,p_host uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select public._social_crew_relationship_between_accounts(p_viewer,p_host) is not distinct from 'blocked'
    or exists(
    select 1 from public.private_social_accounts viewer
    join public.private_social_accounts host on host.id=p_host
    join public.social_mutes mute
      on (mute.muter_profile_id=viewer.profile_id and mute.muted_profile_id=host.profile_id)
      or (mute.muter_profile_id=host.profile_id and mute.muted_profile_id=viewer.profile_id)
    where viewer.id=p_viewer
  );
$$;

create function public._crawl_join_has_invite(p_crew uuid,p_actor uuid,p_share text,p_invitation uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.social_crews crew join public.plans plan on plan.id=crew.plan_id
    where crew.id=p_crew and plan.invite_token=p_share
  ) or exists(
    select 1 from public.social_crew_invitations
    where id=p_invitation and crew_id=p_crew and target_account_id=p_actor
      and state='pending' and expires_at>now()
  );
$$;

create function public.read_crawl_admission(
  p_crew_id uuid,p_actor_account_id uuid,p_share text,p_invitation_id uuid
) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'acceptsRequests', crew.accepts_join_requests and (
      crew.owner_account_id is not distinct from p_actor_account_id
      or public._social_crew_plan_expiry(crew.id) is not null),
    'capacity', coalesce(crew.capacity,20),
    'title', plan.title,
    'status', plan.status,
    'hostHandle', profile.handle,
    'startsAt', to_char(plan.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'meetingVenueId', coalesce(crew.meeting_venue_id, stop.venue_id),
    'meetingVenueName', stop.venue_name,
    'joinRequestState', case
      when latest.state='pending' and latest.expires_at>now() then 'pending'
      when latest.state='declined' then 'declined'
      else 'none' end,
    'shareToken', case when crew.owner_account_id=p_actor_account_id then plan.invite_token else null end
  )
  from public.social_crews crew
  join public.plans plan on plan.id=crew.plan_id and plan.social_owner_account_id=crew.owner_account_id
  join public.private_social_accounts host on host.id=crew.owner_account_id and host.ownership_state='active'
  join public.profiles profile on profile.id=host.profile_id and profile.tombstoned_at is null
  join public.social_crew_members owner on owner.crew_id=crew.id and owner.social_account_id=host.id
    and owner.role='owner' and owner.state='active'
  join public.plan_crew_members owner_seat on owner_seat.id=owner.plan_member_id
    and owner_seat.plan_id=plan.id and owner_seat.social_account_id=host.id
  left join lateral (
    select s.venue_id,s.venue_name from public.plan_stops s
    where s.plan_id=plan.id and (crew.meeting_venue_id is null or s.venue_id=crew.meeting_venue_id)
    order by s.position,s.venue_id limit 1
  ) stop on true
  left join lateral (
    select request.state,request.expires_at from public.social_crew_join_requests request
    where request.crew_id=crew.id and request.requester_account_id=p_actor_account_id
    order by request.created_at desc,request.id desc limit 1
  ) latest on true
  where crew.id=p_crew_id
    and (
      p_actor_account_id=crew.owner_account_id
      or (p_actor_account_id is not null
        and not public._crawl_join_host_hidden(p_actor_account_id,crew.owner_account_id)
        and (exists(select 1 from public.social_crew_members member
            join public.plan_crew_members seat on seat.id=member.plan_member_id
              and seat.plan_id=plan.id and seat.social_account_id=p_actor_account_id
            where member.crew_id=crew.id and member.social_account_id=p_actor_account_id and member.state='active')
          or (not public._social_crew_admission_ineligible(crew.id,p_actor_account_id)
            and (crew.visibility='open'
              or (public._social_crew_plan_expiry(crew.id) is not null
                and public._crawl_join_has_invite(crew.id,p_actor_account_id,p_share,p_invitation_id))
              or (crew.visibility='friends' and public._social_crew_relationship_between_accounts(
                p_actor_account_id,crew.owner_account_id)='mutual')))))
      or (p_actor_account_id is null and public._social_crew_plan_expiry(crew.id) is not null
        and (crew.visibility='open' or public._crawl_join_has_invite(crew.id,null,p_share,null)))
    );
$$;

create function public.update_crawl_admission_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_accepts_requests boolean,p_capacity integer,
  p_expected_authority_revision integer,p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_replay jsonb; v_revision integer; v_response jsonb;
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
  if v_revision is distinct from p_expected_authority_revision or p_capacity < (
    select count(*) from public.social_crew_members where crew_id=p_crew_id and state='active'
  ) then
    return public._social_crew_fail_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,'conflict');
  end if;
  update public.social_crews
  set accepts_join_requests=p_accepts_requests,capacity=p_capacity,
      authority_revision=authority_revision+1,updated_at=now()
  where id=p_crew_id returning authority_revision into v_revision;
  v_response:=jsonb_build_object('ok',true,'code','updated','authority_revision',v_revision);
  return public._social_crew_finish_write(p_actor_account_id,'admission-settings',p_idempotency_key,p_payload_digest,v_response);
end;
$$;

create function public.filter_open_crawl_ids(p_actor_account_id uuid,p_crew_ids uuid[])
returns uuid[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(crew.id),array[]::uuid[])
  from public.social_crews crew
  where crew.id=any(p_crew_ids) and crew.visibility='open'
    and not public._social_crew_admission_ineligible(crew.id,p_actor_account_id)
    and not public._crawl_join_host_hidden(p_actor_account_id,crew.owner_account_id);
$$;

create function public.request_social_crew_join_with_invite_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_action text,p_idempotency_key text,p_payload_digest text,
  p_share text,p_invitation_id uuid
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_replay jsonb; v_owner uuid; v_visibility text; v_expiry timestamptz;
  v_accepts boolean; v_invited boolean;
  v_request public.social_crew_join_requests%rowtype;
  v_id uuid:=gen_random_uuid(); v_response jsonb;
begin
  v_replay:=public._social_crew_begin_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  perform 1 from public.social_crews where id=p_crew_id for update;
  select owner_account_id, visibility, accepts_join_requests into v_owner, v_visibility, v_accepts from public.social_crews where id=p_crew_id;
  if v_owner is null then
    return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'not_found'); end if;
  if p_action='cancelled' then
    select * into v_request from public.social_crew_join_requests
      where crew_id=p_crew_id and requester_account_id=p_actor_account_id and state='pending' for update;
    if not found then return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'not_found'); end if;
    update public.social_crew_join_requests set state='cancelled',decided_at=now() where id=v_request.id;
    v_response:=jsonb_build_object('ok',true,'code','cancelled','request_id',v_request.id);
  elsif p_action='pending' then
    if public._social_crew_admission_refused(p_crew_id,p_actor_account_id)
      or public._crawl_join_host_hidden(p_actor_account_id,v_owner) then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'not_found'); end if;
    v_invited:=public._crawl_join_has_invite(p_crew_id,p_actor_account_id,p_share,p_invitation_id);
    if v_visibility<>'open' and not v_invited and (v_visibility<>'friends'
      or public._social_crew_relationship_between_accounts(p_actor_account_id,v_owner) is distinct from 'mutual')
    then return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'not_found'); end if;
    v_expiry:=public._social_crew_plan_expiry(p_crew_id);
    if v_expiry is null or v_expiry<=now() then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,
        case when exists(select 1 from public.social_crews crew join public.plans plan on plan.id=crew.plan_id where crew.id=p_crew_id and plan.status='abandoned') then 'not_found' else 'invalid' end); end if;
    update public.social_crew_join_requests set state='expired',decided_at=now()
      where crew_id=p_crew_id and requester_account_id=p_actor_account_id and state='pending' and now()>=expires_at;
    if exists(select 1 from public.social_crew_members
      where crew_id=p_crew_id and social_account_id=p_actor_account_id and state='active') then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'already_member'); end if;
    if exists(select 1 from public.social_crew_join_requests
      where crew_id=p_crew_id and requester_account_id=p_actor_account_id and state='pending') then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'already_pending'); end if;
    if not v_accepts then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'requests_closed'); end if;
    insert into public.social_crew_join_requests(id,crew_id,requester_account_id,expires_at,used_invite)
      values(v_id,p_crew_id,p_actor_account_id,v_expiry,v_invited);
    v_response:=jsonb_build_object('ok',true,'code','requested','request_id',v_id);
  else return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'invalid'); end if;
  return public._social_crew_finish_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,v_response);
end;
$$;

create or replace function public.request_social_crew_join_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_action text,p_idempotency_key text,p_payload_digest text
) returns jsonb language sql security definer set search_path='' as $$
  select public.request_social_crew_join_with_invite_atomic(
    p_actor_account_id,p_crew_id,p_action,p_idempotency_key,p_payload_digest,null,null);
$$;

create or replace function public.decide_social_crew_join_request_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_request_id uuid,p_decision text,p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_operation text:='join-decision:'||p_crew_id::text; v_replay jsonb;
  v_request public.social_crew_join_requests%rowtype; v_role text; v_decider uuid; v_owner uuid;
  v_visibility text; v_rel text; v_member uuid; v_response jsonb;
begin
  v_replay:=public._social_crew_begin_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  perform 1 from public.social_crews where id=p_crew_id for update;
  if not found then return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found'); end if;
  select * into v_request from public.social_crew_join_requests
    where id=p_request_id and crew_id=p_crew_id for update;
  if not found then return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found'); end if;
  v_role:=public._social_crew_member_role(p_crew_id,p_actor_account_id);
  if v_role is null or v_role not in ('owner','cohost') then return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found'); end if;
  if v_request.state<>'pending' then return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'already_decided'); end if;
  if now()>=v_request.expires_at then
    update public.social_crew_join_requests set state='expired',decided_at=now() where id=v_request.id;
    return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'expired'); end if;
  select id into v_decider from public.social_crew_members where crew_id=p_crew_id and social_account_id=p_actor_account_id and state='active';
  if p_decision='accepted' then
    select owner_account_id, visibility into v_owner, v_visibility from public.social_crews where id=p_crew_id;
    v_rel:=public._social_crew_relationship_between_accounts(v_request.requester_account_id,v_owner);
    if v_visibility='open' or v_request.used_invite then
      if v_rel is distinct from 'blocked' then
        null;
      else
        return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found');
      end if;
    elsif v_rel is distinct from 'mutual' then
      return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found');
    end if;
    if public._social_crew_admission_refused(p_crew_id,v_request.requester_account_id)
      or public._crawl_join_host_hidden(v_request.requester_account_id,v_owner) then
      return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found'); end if;
    -- A new statement, so it reads what committed while the account locks waited.
    if not exists(select 1 from public.private_social_accounts where id=p_actor_account_id and ownership_state='active')
      or coalesce(public._social_crew_member_role(p_crew_id,p_actor_account_id),'') not in ('owner','cohost') then
      return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'not_found'); end if;
    v_member:=public._activate_social_crew_member(p_crew_id,v_request.requester_account_id);
    if v_member is null then return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'full'); end if;
    v_response:=jsonb_build_object('ok',true,'code','accepted','member_id',v_member);
  elsif p_decision='declined' then v_response:=jsonb_build_object('ok',true,'code','declined');
  else return public._social_crew_fail_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,'invalid'); end if;
  update public.social_crew_join_requests set state=p_decision,decided_at=now(),decided_by_member_id=v_decider where id=v_request.id;
  return public._social_crew_finish_write(p_actor_account_id,v_operation,p_idempotency_key,p_payload_digest,v_response);
end;
$$;

create or replace function public.read_social_crew_join_requests(
  p_viewer_account_id uuid,
  p_viewer_profile_id uuid,
  p_crew_id uuid
) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with actor as (
    select account.id
    from public.private_social_accounts account
    join public.profiles profile on profile.id = account.profile_id
    where account.id = p_viewer_account_id
      and account.profile_id = p_viewer_profile_id
      and account.ownership_state = 'active'
  ),
  manager as (
    select crew.id as crew_id, crew.owner_account_id, crew.visibility
    from actor
    join public.social_crews crew on crew.id = p_crew_id
    join public.plans plan
      on plan.id = crew.plan_id
      and plan.social_owner_account_id = crew.owner_account_id
    join public.private_social_accounts owner_account
      on owner_account.id = crew.owner_account_id
      and owner_account.ownership_state = 'active'
    join public.social_crew_members owner_member
      on owner_member.crew_id = crew.id
      and owner_member.social_account_id = crew.owner_account_id
      and owner_member.role = 'owner'
      and owner_member.state = 'active'
    join public.plan_crew_members owner_plan_member
      on owner_plan_member.id = owner_member.plan_member_id
      and owner_plan_member.plan_id = crew.plan_id
      and owner_plan_member.social_account_id = crew.owner_account_id
    join public.social_crew_members member
      on member.crew_id = crew.id
      and member.social_account_id = actor.id
      and member.state = 'active'
    join public.plan_crew_members plan_member
      on plan_member.id = member.plan_member_id
      and plan_member.plan_id = crew.plan_id
      and plan_member.social_account_id = actor.id
    where public._social_crew_member_role(p_crew_id, actor.id)
      in ('owner','cohost')
  ),
  pending as (
    select request.id, profile.handle, request.created_at
    from manager
    join public.social_crew_join_requests request on request.crew_id=manager.crew_id
    join public.private_social_accounts account
      on account.id=request.requester_account_id and account.ownership_state='active'
    join public.profiles profile on profile.id=account.profile_id
    where request.state='pending' and request.expires_at>statement_timestamp()
      and not public._social_crew_admission_ineligible(request.crew_id,request.requester_account_id)
      and not public._crawl_join_host_hidden(request.requester_account_id,manager.owner_account_id)
      and (manager.visibility='open' or request.used_invite or public._social_crew_relationship_between_accounts(
        request.requester_account_id,manager.owner_account_id)='mutual')
      and not exists(select 1 from public.social_crew_members member
        where member.crew_id=request.crew_id and member.social_account_id=request.requester_account_id
          and member.state='active')
    order by request.created_at,request.id
    limit 51
  )
  select jsonb_build_object(
    'items',coalesce((
      select jsonb_agg(jsonb_build_object('requestId',id,'requesterHandle',handle) order by created_at,id)
      from (select * from pending order by created_at,id limit 50) page
    ),'[]'::jsonb),
    'hasMore',(select count(*)>50 from pending)
  )
  from manager;
$$;

create or replace function public.open_social_crew_with_plan_atomic(
  p_actor_account_id uuid,p_plan_id uuid,p_host_token_hash text,
  p_capacity integer,p_meeting_venue_id text,p_description text,
  p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_response jsonb; v_crew uuid;
begin
  if p_capacity is null or p_capacity < 4 or p_capacity > 20
    or p_description is null or char_length(btrim(p_description)) not between 1 and 140
    or p_meeting_venue_id is null or char_length(p_meeting_venue_id) not between 1 and 120 then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if not exists(
    select 1 from public.plan_stops stop
    where stop.plan_id=p_plan_id and stop.venue_id=p_meeting_venue_id
  ) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  v_response:=public.create_social_crew_atomic(
    p_actor_account_id,p_plan_id,p_host_token_hash,'open',p_idempotency_key,p_payload_digest
  );
  if coalesce((v_response->>'ok')::boolean,false) is not true or v_response->>'code'='replayed' then
    return v_response;
  end if;
  v_crew:=(v_response->>'crew_id')::uuid;
  update public.social_crews
  set capacity=p_capacity,
      meeting_venue_id=p_meeting_venue_id,
      description=btrim(p_description),
      updated_at=now()
  where id=v_crew and owner_account_id=p_actor_account_id and plan_id=p_plan_id;
  if not found then
    raise exception 'open crawl % did not land on its own crew', v_crew;
  end if;
  return v_response;
end;
$$;

create or replace function public.read_social_crew_snapshot(
  p_viewer_account_id uuid,
  p_viewer_profile_id uuid,
  p_crew_id uuid
) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with actor as (
    select account.id as account_id, profile.id as profile_id
    from public.private_social_accounts account
    join public.profiles profile on profile.id=account.profile_id
    where account.id=p_viewer_account_id
      and account.profile_id=p_viewer_profile_id
      and account.ownership_state='active'
  ),
  authority as (
    select
      crew.id as crew_id,
      crew.plan_id,
      crew.owner_account_id,
      owner_account.profile_id as owner_profile_id,
      owner_profile.handle as owner_handle,
      crew.visibility,
      crew.authority_revision,
      plan.title,
      plan.start_time,
      plan.created_at,
      plan.route_revision,
      plan.status,
      plan.night_context,
      plan.ending,
      plan.anchor_venue_id,
      plan.anchor_source,
      plan.plan_outcome,
      plan.route_ready_at
    from public.social_crews crew
    join public.plans plan
      on plan.id=crew.plan_id
      and plan.social_owner_account_id=crew.owner_account_id
    join public.private_social_accounts owner_account
      on owner_account.id=crew.owner_account_id
      and owner_account.ownership_state='active'
    join public.profiles owner_profile on owner_profile.id=owner_account.profile_id
    join public.social_crew_members owner_member
      on owner_member.crew_id=crew.id
      and owner_member.social_account_id=crew.owner_account_id
      and owner_member.role='owner'
      and owner_member.state='active'
    join public.plan_crew_members owner_plan_member
      on owner_plan_member.id=owner_member.plan_member_id
      and owner_plan_member.plan_id=plan.id
      and owner_plan_member.social_account_id=crew.owner_account_id
    where crew.id=p_crew_id
  ),
  relationship as (
    select case
      when actor.account_id=authority.owner_account_id then 'self'
      else coalesce(
        public.social_relationship_between_profiles(
          actor.profile_id,authority.owner_profile_id
        ),
        'denied'
      )
    end as state
    from actor cross join authority
  ),
  viewer_membership as (
    select member.id,member.state,member.plan_member_id
    from actor
    join authority on true
    join public.social_crew_members member
      on member.crew_id=authority.crew_id
      and member.social_account_id=actor.account_id
  ),
  viewer_member_authority as (
    select viewer_membership.id
    from actor
    join authority on true
    join viewer_membership on viewer_membership.state='active'
    join public.plan_crew_members plan_member
      on plan_member.id=viewer_membership.plan_member_id
      and plan_member.plan_id=authority.plan_id
      and plan_member.social_account_id=actor.account_id
  ),
  latest_request as (
    select request.state, request.expires_at
    from actor cross join authority
    join public.social_crew_join_requests request
      on request.crew_id=authority.crew_id
      and request.requester_account_id=actor.account_id
    order by request.created_at desc,request.id desc
    limit 1
  ),
  request_projection as (
    select case
      when request.state='pending'
        and request.expires_at>statement_timestamp() then 'pending'
      when request.state='declined' then 'declined'
      else 'none'
    end as state
    from latest_request request
    union all
    select 'none'
    where not exists(select 1 from latest_request)
  ),
  active_members as (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'memberId',member.id,
        'accountId',member.social_account_id,
        'profileId',account.profile_id,
        'planMemberId',member.plan_member_id,
        'handle',profile.handle,
        'role',member.role,
        'state',member.state,
        'joinedAt',to_char(member.joined_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      ) order by member.joined_at,member.id
    ),'[]'::jsonb) as rows
    from authority
    join public.social_crew_members member
      on member.crew_id=authority.crew_id and member.state='active'
    join public.private_social_accounts account
      on account.id=member.social_account_id and account.ownership_state='active'
    join public.profiles profile on profile.id=account.profile_id
    join public.plan_crew_members plan_member
      on plan_member.id=member.plan_member_id
      and plan_member.plan_id=authority.plan_id
      and plan_member.social_account_id=member.social_account_id
  ),
  stops as (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'venueId',stop.venue_id,
        'venueName',stop.venue_name,
        'position',stop.position
      ) order by stop.position
    ),'[]'::jsonb) as rows
    from authority
    join public.plan_stops stop on stop.plan_id=authority.plan_id
  ),
  actions as (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id',action.id,
        'type',action.type,
        'stopPosition',action.stop_position,
        'ending',action.ending,
        'createdAt',to_char(action.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      ) order by action.created_at,action.id
    ),'[]'::jsonb) as rows
    from authority
    join public.plan_actions action on action.plan_id=authority.plan_id
  ),
  first_stop as (
    select stop.venue_id, stop.venue_name
    from authority
    join public.plan_stops stop on stop.plan_id=authority.plan_id
    order by stop.position, stop.venue_id
    limit 1
  ),
  member_count as (
    select count(*)::integer as value
    from authority
    join public.social_crew_members member
      on member.crew_id=authority.crew_id and member.state='active'
    join public.private_social_accounts account
      on account.id=member.social_account_id and account.ownership_state='active'
    join public.plan_crew_members plan_member
      on plan_member.id=member.plan_member_id
      and plan_member.plan_id=authority.plan_id
      and plan_member.social_account_id=member.social_account_id
  ),
  member_snapshot as (
    select jsonb_build_object(
      'kind','member',
      'ownerRelationship',relationship.state,
      'crew',jsonb_build_object(
        'crewId',authority.crew_id,
        'planId',authority.plan_id,
        'ownerAccountId',authority.owner_account_id,
        'ownerProfileId',authority.owner_profile_id,
        'visibility',authority.visibility,
        'authorityRevision',authority.authority_revision,
        'joinRequestState','none',
        'members',active_members.rows
      ),
      'plan',jsonb_build_object(
        'plan',jsonb_build_object(
          'id',authority.plan_id,
          'title',authority.title,
          'startTime',to_char(authority.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'createdAt',to_char(authority.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'routeRevision',authority.route_revision,
          'status',authority.status,
          'anchorVenueId',authority.anchor_venue_id,
          'anchorSource',authority.anchor_source,
          'outcome',authority.plan_outcome,
          'routeReadyAt',case when authority.route_ready_at is null then null else
            to_char(authority.route_ready_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end
        ),
        'stops',stops.rows,
        'context',case when authority.night_context is null then null else jsonb_build_object(
          'nightArea',authority.night_context->'nightArea',
          'daypart',authority.night_context->'daypart',
          'partyType',authority.night_context->'partyType',
          'groupSize',authority.night_context->'groupSize',
          'budget',authority.night_context->'budget',
          'budgetLimitPence',authority.night_context->'budgetLimitPence',
          'zeroProof',authority.night_context->'zeroProof',
          'wetherspoonsPreferred',authority.night_context->'wetherspoonsPreferred',
          'atmosphere',authority.night_context->'atmosphere',
          'foodNeeds',authority.night_context->'foodNeeds',
          'accessibility',authority.night_context->'accessibility',
          'transportConstraints',authority.night_context->'transportConstraints'
        ) end,
        'actions',actions.rows,
        'ending',authority.ending
      )
    ) as value
    from authority cross join relationship cross join active_members cross join stops cross join actions
  ),
  preview_snapshot as (
    select jsonb_build_object(
      'kind','preview',
      'preview',jsonb_build_object(
        'title',authority.title,
        'status',authority.status,
        'nightArea',authority.night_context->'nightArea',
        'startsAt',to_char(authority.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'joinRequestState',request_projection.state
      )
    ) as value
    from authority cross join request_projection
  ),
  open_preview_snapshot as (
    select jsonb_build_object(
      'kind','preview',
      'preview',jsonb_build_object(
        'title',authority.title,
        'status',authority.status,
        'nightArea',authority.night_context->'nightArea',
        'startsAt',to_char(authority.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'joinRequestState',request_projection.state,
        'hostHandle',authority.owner_handle,
        'stopVenueId',first_stop.venue_id,
        'stopVenueName',first_stop.venue_name,
        'memberCount',member_count.value
      )
    ) as value
    from authority
    cross join request_projection
    cross join member_count
    left join first_stop on true
  )
  select case
    when not exists(select 1 from actor)
      or not exists(select 1 from authority) then null::jsonb
    when exists(select 1 from viewer_member_authority)
      and (select state from relationship) is distinct from 'blocked'
      then (select value from member_snapshot)
    when exists(select 1 from viewer_membership) then null::jsonb
    when (select visibility from authority)='friends'
      and (select state from relationship)='mutual'
      then (select value from preview_snapshot)
    when (select visibility from authority)='open'
      and (select state from relationship) is distinct from 'blocked'
      then (select value from open_preview_snapshot)
    else null::jsonb
  end;
$$;

create or replace function public.read_social_crew_member_page(
  p_viewer_account_id uuid,
  p_viewer_profile_id uuid,
  p_cursor_joined_at timestamptz,
  p_cursor_member_id uuid,
  p_limit integer
) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with valid_input as (
    select p_limit as page_limit
    where p_limit between 1 and 50
      and ((p_cursor_joined_at is null and p_cursor_member_id is null)
        or (p_cursor_joined_at is not null and p_cursor_member_id is not null))
  ),
  actor as (
    select account.id as account_id, profile.id as profile_id
    from valid_input
    join public.private_social_accounts account
      on account.id=p_viewer_account_id
      and account.profile_id=p_viewer_profile_id
      and account.ownership_state='active'
    join public.profiles profile on profile.id=account.profile_id
  ),
  authorised as (
    select
      crew.id as crew_id,
      plan.title,
      plan.status,
      plan.night_context->'nightArea' as night_area,
      plan.start_time,
      member.id as member_id,
      member.social_account_id as account_id,
      actor.profile_id,
      member.role,
      member.state,
      member.joined_at
    from actor
    join public.social_crew_members member
      on member.social_account_id=actor.account_id and member.state='active'
    join public.social_crews crew on crew.id=member.crew_id
    join public.plans plan
      on plan.id=crew.plan_id
      and plan.social_owner_account_id=crew.owner_account_id
    join public.plan_crew_members plan_member
      on plan_member.id=member.plan_member_id
      and plan_member.plan_id=plan.id
      and plan_member.social_account_id=actor.account_id
    join public.private_social_accounts owner_account
      on owner_account.id=crew.owner_account_id and owner_account.ownership_state='active'
    join public.profiles owner_profile on owner_profile.id=owner_account.profile_id
    join public.social_crew_members owner_member
      on owner_member.crew_id=crew.id
      and owner_member.social_account_id=crew.owner_account_id
      and owner_member.role='owner'
      and owner_member.state='active'
    join public.plan_crew_members owner_plan_member
      on owner_plan_member.id=owner_member.plan_member_id
      and owner_plan_member.plan_id=plan.id
      and owner_plan_member.social_account_id=crew.owner_account_id
    where coalesce(
      public.social_relationship_between_profiles(
        actor.profile_id,owner_account.profile_id
      ),
      'denied'
    ) is distinct from 'blocked'
      and (p_cursor_joined_at is null
        or (member.joined_at,member.id)<(p_cursor_joined_at,p_cursor_member_id))
  ),
  bounded as (
    select authorised.*
    from authorised
    order by joined_at desc,member_id desc
    limit (select page_limit+1 from valid_input)
  ),
  positioned as (
    select bounded.*,
      row_number() over(order by joined_at desc,member_id desc) as row_number
    from bounded
  ),
  page as (
    select
      count(*) as bounded_count,
      coalesce(jsonb_agg(
        jsonb_build_object(
          'crewId',crew_id,
          'title',title,
          'status',status,
          'nightArea',night_area,
          'startsAt',to_char(start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'memberId',member_id,
          'accountId',account_id,
          'profileId',profile_id,
          'role',role,
          'state',state,
          'joinedAt',to_char(joined_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        ) order by joined_at desc,member_id desc
      ) filter(where row_number<=(select page_limit from valid_input)),'[]'::jsonb) as items
    from positioned
  ),
  last_returned as (
    select joined_at,member_id
    from positioned
    where row_number=(select page_limit from valid_input)
  )
  select case when not exists(select 1 from actor) then null::jsonb else
    jsonb_build_object(
      'items',page.items,
      'hasMore',page.bounded_count>(select page_limit from valid_input),
      'cursorPosition',case
        when page.bounded_count>(select page_limit from valid_input) then (
          select jsonb_build_object(
            'joinedAt',to_char(last_returned.joined_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
            'memberId',last_returned.member_id
          ) from last_returned
        ) else null end
    ) end
  from page;
$$;

revoke all on function public._crawl_join_host_hidden(uuid,uuid),
  public._crawl_join_has_invite(uuid,uuid,text,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.read_crawl_admission(uuid,uuid,text,uuid),
  public.update_crawl_admission_atomic(uuid,uuid,boolean,integer,integer,text,text),
  public.filter_open_crawl_ids(uuid,uuid[]),
  public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid)
  from public,anon,authenticated;
grant execute on function public.read_crawl_admission(uuid,uuid,text,uuid),
  public.update_crawl_admission_atomic(uuid,uuid,boolean,integer,integer,text,text),
  public.filter_open_crawl_ids(uuid,uuid[]),
  public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid)
  to service_role;

commit;
