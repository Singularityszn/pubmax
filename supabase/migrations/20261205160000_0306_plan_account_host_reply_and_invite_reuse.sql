-- Follows 0304, which is applied and stays as it is.
-- 1. The host account's own invite reply answers a distinct host outcome before
--    it touches a seat or a reply, so the app can answer 409, not a seat mismatch.
-- 2. A one-use invite redeemed by an account whose live seat already
--    collaborates reuses that seat and stays unused, because it grants nothing.
-- 3. A Crew made from a Plan never takes a host seat that another account
--    claimed. An unclaimed host seat still serves the verified actor. The body
--    is 0110's with that one check.
begin;

create or replace function public.save_plan_account_invite_reply(
  p_plan_id uuid, p_submitter_hash text, p_display_name text, p_status text,
  p_member_id uuid, p_existing_member_id uuid, p_member_name text,
  p_member_token_hash text, p_member_join_key_hash text, p_member_request_hash text,
  p_joined_at timestamptz, p_rsvp_ceiling integer, p_user_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_previous public.plan_invite_rsvps%rowtype;
  v_existing public.plan_crew_members%rowtype;
  v_member uuid;
  v_result jsonb;
  v_was_update boolean;
begin
  if p_status not in ('going','maybe','declined') or char_length(p_display_name) not between 1 and 60
    or char_length(p_member_name) not between 1 and 40 or p_submitter_hash !~ '^[0-9a-f]{64}$'
    or p_member_token_hash !~ '^[0-9a-f]{64}$' or p_member_join_key_hash !~ '^[0-9a-f]{64}$'
    or p_member_request_hash !~ '^[0-9a-f]{64}$' or p_rsvp_ceiling < 1 then
    return jsonb_build_object('outcome','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('plan:join-account:' || p_plan_id::text || ':' || p_user_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('plan:join:' || p_plan_id::text, 0));
  if not exists (select 1 from public.plans where id = p_plan_id and social_owner_account_id is null) then
    return jsonb_build_object('outcome','not_found');
  end if;
  if exists (select 1 from public.plan_crew_members where plan_id = p_plan_id and user_id = p_user_id
    and membership_revoked_at is null and id = (select id from public.plan_crew_members
      where plan_id = p_plan_id and membership_revoked_at is null order by joined_at, id limit 1)) then
    return jsonb_build_object('outcome','host');
  end if;
  select * into v_previous from public.plan_invite_rsvps
    where plan_id = p_plan_id and submitter_hash = p_submitter_hash for update;
  v_was_update := found;
  if not v_was_update and (select count(*) from public.plan_invite_rsvps where plan_id=p_plan_id) >= p_rsvp_ceiling then
    return jsonb_build_object('outcome','rsvp_full');
  end if;
  if p_existing_member_id is not null then
    select * into v_existing from public.plan_crew_members
      where plan_id = p_plan_id and id = p_existing_member_id and membership_revoked_at is null;
    if v_existing.id is null or (v_existing.user_id is distinct from p_user_id
       and v_previous.member_id is distinct from p_existing_member_id) then
      return jsonb_build_object('outcome','forbidden');
    end if;
  end if;
  v_member := pubmax_private.reconcile_account_invite_seat(p_plan_id,p_user_id,p_submitter_hash,p_joined_at);
  if v_member is not null and not v_was_update then
    insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status,member_id,updated_at)
      values(p_plan_id,p_submitter_hash,p_display_name,p_status,v_member,p_joined_at);
  end if;
  if v_member is not null and v_was_update and v_previous.member_id is distinct from v_member then
    update public.plan_invite_rsvps set member_id=v_member where id=v_previous.id;
  end if;
  v_result := public.save_plan_invite_rsvp_reply(p_plan_id,p_submitter_hash,p_display_name,p_status,
    p_member_id,v_member,
    p_member_name,p_member_token_hash,p_member_join_key_hash,p_member_request_hash,p_joined_at,p_rsvp_ceiling);
  if v_result->>'outcome' <> 'saved' then raise exception 'reply refused' using errcode='P0002'; end if;
  if p_status = 'going' then
    v_member := (v_result->>'member_id')::uuid;
    update public.plan_crew_members set user_id=p_user_id, token_hash=p_member_token_hash
      where plan_id=p_plan_id and id=v_member and (user_id is null or user_id=p_user_id);
    if not found then raise exception 'reply seat conflict' using errcode='P0001'; end if;
  end if;
  return v_result || jsonb_build_object('is_update',v_was_update,
    'status_changed',v_previous.status is distinct from p_status);
exception
  when sqlstate 'P0001' or unique_violation then return jsonb_build_object('outcome','forbidden');
  when sqlstate 'P0002' then return v_result;
end;
$$;
revoke all on function public.save_plan_account_invite_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer,uuid)
  from public, anon, authenticated;
grant execute on function public.save_plan_account_invite_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer,uuid) to service_role;

create or replace function public.redeem_plan_account_invite_seat_atomic(
  p_plan_id uuid, p_invite_token_hash text, p_member_id uuid, p_member_name text,
  p_member_token_hash text, p_joined_at timestamptz, p_idempotency_key_hash text,
  p_request_hash text, p_user_id uuid, p_submitter_hash text, p_previous_token_hash text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_request public.plan_account_join_requests%rowtype;
  v_legacy public.plan_crew_members%rowtype;
  v_invite public.plan_invites%rowtype;
  v_member uuid;
  v_outcome text;
  v_anon_hash text;
begin
  perform pg_advisory_xact_lock(hashtextextended('plan:join-account:' || p_plan_id::text || ':' || p_user_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('plan:join:' || p_plan_id::text, 0));
  if not exists (select 1 from public.plans where id=p_plan_id and social_owner_account_id is null) then return 'not_found'; end if;
  select * into v_request from public.plan_account_join_requests where plan_id=p_plan_id and key_hash=p_idempotency_key_hash;
  if found then
    if v_request.user_id <> p_user_id or v_request.request_hash <> p_request_hash then return 'conflict'; end if;
    if not exists (select 1 from public.plan_crew_members where id=v_request.member_id and plan_id=p_plan_id
      and user_id=p_user_id and membership_revoked_at is null and token_hash=p_member_token_hash) then return 'conflict'; end if;
    return 'replayed';
  end if;
  select * into v_legacy from public.plan_crew_members where plan_id=p_plan_id and join_key_hash=p_idempotency_key_hash;
  v_anon_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    '{"name":' || pg_catalog.to_json(p_member_name)::text || ',"inviteHash":' ||
    pg_catalog.to_json(p_invite_token_hash)::text || '}', 'UTF8'), 'sha256'), 'hex');
  if v_legacy.id=p_member_id and v_legacy.user_id is null and v_legacy.membership_revoked_at is null
    and v_legacy.join_request_hash=v_anon_hash and v_legacy.token_hash=p_previous_token_hash
    and v_legacy.name=p_member_name and v_legacy.can_collaborate then
    v_outcome := public.claim_plan_membership(p_plan_id,p_member_id,p_user_id);
    if v_outcome not in ('claimed','already_claimed') then return 'account_conflict'; end if;
    update public.plan_crew_members set token_hash=p_member_token_hash where id=p_member_id;
    insert into public.plan_account_join_requests(plan_id,key_hash,request_hash,user_id,member_id)
      values(p_plan_id,p_idempotency_key_hash,p_request_hash,p_user_id,p_member_id);
    return 'replayed';
  end if;
  if found and (v_legacy.user_id is distinct from p_user_id or v_legacy.join_request_hash is distinct from p_request_hash) then return 'conflict'; end if;
  if v_legacy.id=p_member_id and v_legacy.membership_revoked_at is null then
    update public.plan_crew_members set token_hash=p_member_token_hash where id=v_legacy.id;
    insert into public.plan_account_join_requests(plan_id,key_hash,request_hash,user_id,member_id)
      values(p_plan_id,p_idempotency_key_hash,p_request_hash,p_user_id,v_legacy.id);
    return 'replayed';
  end if;
  select * into v_invite from public.plan_invites where plan_id=p_plan_id
    and token_hash=pubmax_private.plan_invite_storage_hash(p_invite_token_hash) for update;
  if not found then return 'not_found'; end if;
  if v_invite.revoked_at is not null then return 'revoked'; end if;
  if v_invite.expires_at <= p_joined_at then return 'expired'; end if;
  if v_invite.redeemed_at is not null then return 'capability_replayed'; end if;
  v_member := pubmax_private.reconcile_account_invite_seat(p_plan_id,p_user_id,p_submitter_hash,p_joined_at);
  if v_member is null then
    v_outcome := public.redeem_plan_invite_account_idempotent_atomic(p_plan_id,p_invite_token_hash,p_member_id,
      p_member_name,p_member_token_hash,p_joined_at,p_idempotency_key_hash,p_request_hash,p_user_id);
    if v_outcome not in ('joined','replayed') then return v_outcome; end if;
    v_member := p_member_id;
  else
    if not exists (select 1 from public.plan_crew_members where plan_id=p_plan_id and id=v_member and can_collaborate) then
      update public.plan_invites set redeemed_at=p_joined_at where id=v_invite.id;
    end if;
    update public.plan_crew_members set token_hash=p_member_token_hash, can_collaborate=true
      where plan_id=p_plan_id and id=v_member;
    v_outcome := 'joined';
  end if;
  insert into public.plan_account_join_requests(plan_id,key_hash,request_hash,user_id,member_id)
    values(p_plan_id,p_idempotency_key_hash,p_request_hash,p_user_id,v_member);
  return v_outcome;
exception when sqlstate 'P0001' then return 'account_conflict';
end;
$$;
revoke all on function public.redeem_plan_account_invite_seat_atomic(uuid,text,uuid,text,text,timestamptz,text,text,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.redeem_plan_account_invite_seat_atomic(uuid,text,uuid,text,text,timestamptz,text,text,uuid,text,text) to service_role;

create or replace function public.create_social_crew_atomic(
  p_actor_account_id uuid,p_plan_id uuid,p_host_token_hash text,p_visibility text,
  p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_replay jsonb; v_plan public.plans%rowtype; v_host public.plan_crew_members%rowtype;
  v_crew uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid(); v_response jsonb;
begin
  v_replay:=public._social_crew_begin_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest);
  if v_replay is not null then return v_replay; end if;
  if p_visibility is null or p_visibility not in ('private','friends','open') then return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'invalid'); end if;
  select * into v_plan from public.plans where id=p_plan_id for update;
  if not found or v_plan.status in ('completed','abandoned') or now() >= v_plan.start_time+interval '8 hours' then
    return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'not_found');
  end if;
  if v_plan.social_owner_account_id is not null then return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'not_found'); end if;
  select * into v_host from public.plan_crew_members
    where plan_id=p_plan_id and token_hash=p_host_token_hash order by joined_at,id limit 1 for update;
  if not found or v_host.id <> (select id from public.plan_crew_members where plan_id=p_plan_id order by joined_at,id limit 1)
    then return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'not_found'); end if;
  if v_host.user_id is not null and v_host.user_id is distinct from
    (select supabase_user_id from public.private_social_accounts where id=p_actor_account_id) then
    return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'not_found'); end if;
  if not exists(select 1 from public.private_social_accounts where id=p_actor_account_id and ownership_state='active') then
    return public._social_crew_fail_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,'not_found'); end if;
  insert into public.social_crews(id,plan_id,owner_account_id,visibility)
    values(v_crew,p_plan_id,p_actor_account_id,p_visibility);
  update public.plan_crew_members set token_hash=encode(extensions.digest(gen_random_uuid()::text || id::text || clock_timestamp()::text,'sha256'),'hex')
    where plan_id=p_plan_id;
  update public.plan_crew_members set social_account_id=p_actor_account_id where id=v_host.id;
  insert into public.social_crew_members(id,crew_id,social_account_id,plan_member_id,role,state)
    values(v_member,v_crew,p_actor_account_id,v_host.id,'owner','active');
  update public.plan_invites set revoked_at=now()
    where plan_id=p_plan_id and revoked_at is null and redeemed_at is null;
  update public.plans set social_owner_account_id=p_actor_account_id where id=p_plan_id;
  v_response:=jsonb_build_object('ok',true,'code','created','crew_id',v_crew,'member_id',v_member);
  return public._social_crew_finish_write(p_actor_account_id,'create',p_idempotency_key,p_payload_digest,v_response);
end;
$$;

commit;
