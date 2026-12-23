-- Four rules for a crew that offers its spare places.
-- 1. A private invite that was used takes one place, whether or not its guest also sent a Going reply.
-- 2. A full crew takes no new request.
-- 3. A crew that takes no requests is not listed.
-- 4. The host's meeting note is its own column. Only a current member's read returns it.
-- Authoring only. Apply separately on the captain's explicit instruction.
begin;

create or replace function pubmax_private.open_crawl_invite_seats(p_crew uuid)
 RETURNS TABLE(id uuid, name text, user_id uuid, joined_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select seat.id,seat.name,seat.user_id,seat.joined_at
  from public.social_crews crew
  join public.plan_crew_members seat on seat.plan_id=crew.plan_id
  where crew.id=p_crew and crew.meeting_venue_id is not null
    and seat.membership_revoked_at is null
    and not exists (
      select 1 from public.plan_invite_rsvps rsvp
      where rsvp.plan_id=seat.plan_id and rsvp.member_id=seat.id and rsvp.status<>'going'
    )
    and not exists (
      select 1 from public.social_crew_members member
      where member.crew_id=crew.id and member.plan_member_id=seat.id
    );
$function$;

create or replace function public.request_social_crew_join_with_invite_atomic(p_actor_account_id uuid, p_crew_id uuid, p_action text, p_idempotency_key text, p_payload_digest text, p_share text, p_invitation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if pubmax_private.crawl_occupied_places(p_crew_id)>=(select coalesce(capacity,20) from public.social_crews where id=p_crew_id)
      and not exists(select 1 from pubmax_private.open_crawl_invite_seats(p_crew_id) seat
        join public.private_social_accounts account on account.supabase_user_id=seat.user_id
        where account.id=p_actor_account_id and account.ownership_state='active') then
      return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'full'); end if;
    insert into public.social_crew_join_requests(id,crew_id,requester_account_id,expires_at,used_invite)
      values(v_id,p_crew_id,p_actor_account_id,v_expiry,v_invited);
    v_response:=jsonb_build_object('ok',true,'code','requested','request_id',v_id);
  else return public._social_crew_fail_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,'invalid'); end if;
  return public._social_crew_finish_write(p_actor_account_id,'join-request',p_idempotency_key,p_payload_digest,v_response);
end;
$function$;

create or replace function pubmax_private.list_open_plan_crawls(p_from timestamp with time zone, p_until timestamp with time zone, p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(listed.row_obj order by listed.start_time, listed.crew_id), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'crewId', crew.id,
      'title', plan.title,
      'startTime', to_char(plan.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'hostHandle', profile.handle,
      'capacity', crew.capacity,
      'meetingVenueId', crew.meeting_venue_id,
      'meetingVenueName', meeting.venue_name,
      'description', crew.description,
      -- The seat count is the join's own: `_activate_social_crew_member`
      -- answers `full` on every active row, whatever the member's account
      -- state, so the list counts the same rows. A narrower count here would
      -- promise a seat the join then refuses (review P3a, PR 2402).
      'memberCount', (
        select count(*)::integer
        from public.social_crew_members
        where crew_id=crew.id and state='active'
      )
    ) as row_obj,
    plan.start_time,
    crew.id as crew_id
    from public.social_crews crew
    join public.plans plan
      on plan.id = crew.plan_id
      and plan.social_owner_account_id = crew.owner_account_id
    join public.private_social_accounts account
      on account.id = crew.owner_account_id
      and account.ownership_state = 'active'
    join public.profiles profile on profile.id = account.profile_id
    join lateral (
      select stop.venue_name
      from public.plan_stops stop
      where stop.plan_id = plan.id and stop.venue_id = crew.meeting_venue_id
      order by stop.position
      limit 1
    ) meeting on true
    where crew.visibility = 'open'
      and crew.accepts_join_requests
      and crew.capacity is not null
      and plan.status not in ('completed','abandoned')
      and plan.start_time >= p_from
      and plan.start_time < p_until
    order by plan.start_time, crew.id
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) listed;
$function$;

create or replace function pubmax_private.list_open_social_crews(p_from timestamp with time zone, p_until timestamp with time zone, p_city text, p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(listed.row_obj order by listed.start_time, listed.crew_id), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'crewId', crew.id,
      'title', plan.title,
      'startTime', to_char(plan.start_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'stopVenueId', stop.venue_id,
      'stopVenueName', stop.venue_name,
      'hostHandle', profile.handle,
      'memberCount', (
        select count(*)::integer
        from public.social_crew_members member
        join public.private_social_accounts member_account
          on member_account.id = member.social_account_id
          and member_account.ownership_state = 'active'
        join public.plan_crew_members plan_member
          on plan_member.id = member.plan_member_id
          and plan_member.plan_id = plan.id
          and plan_member.social_account_id = member.social_account_id
        where member.crew_id = crew.id and member.state = 'active'
      )
    ) as row_obj,
    plan.start_time,
    crew.id as crew_id
    from public.social_crews crew
    join public.plans plan
      on plan.id = crew.plan_id
      and plan.social_owner_account_id = crew.owner_account_id
    join public.private_social_accounts account
      on account.id = crew.owner_account_id
      and account.ownership_state = 'active'
    join public.profiles profile on profile.id = account.profile_id
    -- Discovery uses same physical Stop 1 rule as preview. Do not filter
    -- invalid rows before ordering or Stop 2 could become the meeting point.
    join lateral (
      select stop.venue_id, stop.venue_name
      from public.plan_stops stop
      where stop.plan_id = plan.id
      order by stop.position, stop.venue_id
      limit 1
    ) stop on stop.venue_id is not null and btrim(stop.venue_id) <> ''
    where crew.visibility = 'open'
      and crew.accepts_join_requests
      and plan.status not in ('completed','abandoned')
      and plan.start_time >= p_from
      and plan.start_time < p_until
      and plan.start_time + interval '8 hours' > statement_timestamp()
      and btrim(coalesce(stop.venue_name,'')) <> ''
      and public.open_plan_stop_matches_city(stop.venue_id, p_city)
    order by plan.start_time, crew.id
    limit least(greatest(coalesce(p_limit, 50), 1), 50)
  ) listed;
$function$;

alter table public.social_crews
  add column meeting_note text check (char_length(meeting_note) between 1 and 280),
  add column meeting_note_revision integer not null default 0 check (meeting_note_revision >= 0);

create function public.read_social_crew_meeting_note(
  p_viewer_account_id uuid, p_viewer_profile_id uuid, p_crew_id uuid
) returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('note', crew.meeting_note, 'revision', crew.meeting_note_revision)
  from public.social_crews crew
  where crew.id = p_crew_id
    and public.read_social_crew_snapshot(p_viewer_account_id, p_viewer_profile_id, p_crew_id)->>'kind' = 'member';
$$;

create function public.set_social_crew_meeting_note(
  p_actor_account_id uuid, p_actor_profile_id uuid, p_crew_id uuid,
  p_note text, p_expected_revision integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_note text;
  v_revision integer;
begin
  select meeting_note, meeting_note_revision into v_note, v_revision
  from public.social_crews where id = p_crew_id and owner_account_id = p_actor_account_id
  for update;

  if not found
    or public._social_crew_member_role(p_crew_id, p_actor_account_id) is distinct from 'owner'
    or not exists (
      select 1 from public.private_social_accounts
      where id = p_actor_account_id and profile_id = p_actor_profile_id
        and ownership_state = 'active' and supabase_user_id is not null
    )
  then
    return pg_catalog.jsonb_build_object('code', 'not_found');
  end if;

  if p_expected_revision is null or p_expected_revision < 0
    or (p_note is not null and (p_note <> btrim(p_note) or char_length(p_note) not between 1 and 280))
  then
    return pg_catalog.jsonb_build_object('code', 'invalid');
  end if;

  if v_note is not distinct from p_note then
    return pg_catalog.jsonb_build_object('note', v_note, 'revision', v_revision);
  end if;
  if v_revision <> p_expected_revision then
    return pg_catalog.jsonb_build_object('code', 'conflict');
  end if;

  update public.social_crews
  set meeting_note = p_note, meeting_note_revision = v_revision + 1
  where id = p_crew_id
  returning meeting_note_revision into v_revision;

  return pg_catalog.jsonb_build_object('note', p_note, 'revision', v_revision);
end;
$$;

revoke all on function public.read_social_crew_meeting_note(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_social_crew_meeting_note(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.read_social_crew_meeting_note(uuid, uuid, uuid) to service_role;
grant execute on function public.set_social_crew_meeting_note(uuid, uuid, uuid, text, integer) to service_role;

commit;
