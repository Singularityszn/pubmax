-- Existing Going replies reserve their Plan seat when the host opens the crawl.
begin;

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
declare v_capacity integer;
begin
  select coalesce(capacity,20) into v_capacity from public.social_crews where id=p_crew for update;
  if pubmax_private.crawl_occupied_places(p_crew)>=v_capacity
    and not exists (
      select 1 from public.social_crew_members
      where crew_id=p_crew and social_account_id=p_account and state='active'
    )
    and not exists (
      select 1 from pubmax_private.open_crawl_invite_seats(p_crew) seat
      join public.private_social_accounts account on account.supabase_user_id=seat.user_id
      where account.id=p_account
    ) then
    return null;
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
declare v_response jsonb; v_crew uuid; v_guest uuid; v_guests uuid[];
begin
  v_response:=pubmax_private.open_social_crew_with_plan_atomic(
    p_actor_account_id,p_plan_id,p_host_token_hash,p_capacity,p_meeting_venue_id,p_description,
    p_idempotency_key,p_payload_digest
  );
  if coalesce((v_response->>'ok')::boolean,false) is not true or v_response->>'code'='replayed' then
    return v_response;
  end if;
  v_crew:=(v_response->>'crew_id')::uuid;
  -- The host can close admission, but an already confirmed seat stays occupied.
  update public.social_crews
  set capacity=greatest(p_capacity,pubmax_private.crawl_occupied_places(v_crew))
  where id=v_crew;

  select array(
    select account.id
    from pubmax_private.open_crawl_invite_seats(v_crew) seat
    join public.private_social_accounts account on account.supabase_user_id=seat.user_id
    join public.profiles profile
      on profile.id=account.profile_id and profile.user_id=seat.user_id and profile.tombstoned_at is null
    where account.ownership_state='active' and account.id<>p_actor_account_id
    order by account.id
  ) into v_guests;
  if cardinality(v_guests)>0 then
    perform 1 from auth.users auth_user
      join public.private_social_accounts account on account.supabase_user_id=auth_user.id
      where account.id=any(v_guests)
      order by auth_user.id for key share of auth_user;
    perform public._lock_social_participant_accounts(v_guests || p_actor_account_id);
    foreach v_guest in array v_guests loop
      if not public._social_crew_admission_ineligible(v_crew,v_guest)
        and not public._crawl_join_host_hidden(v_guest,p_actor_account_id) then
        perform public._activate_social_crew_member(v_crew,v_guest);
      end if;
    end loop;
  end if;
  return v_response;
end;
$$;

create or replace function public.update_crawl_admission_atomic(
  p_actor_account_id uuid,p_crew_id uuid,p_accepts_requests boolean,p_capacity integer,
  p_expected_authority_revision integer,p_idempotency_key text,p_payload_digest text
) returns jsonb language plpgsql security definer set search_path=''
as $$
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
  if v_revision is distinct from p_expected_authority_revision
    or p_capacity < pubmax_private.crawl_occupied_places(p_crew_id) then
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
      'inviteGuests',case when snapshot->>'ownerRelationship'='self' then (
        select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by joined_at,id),'[]'::jsonb)
        from pubmax_private.open_crawl_invite_seats(p_crew_id)
      ) else '[]'::jsonb end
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
  public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text),
  public.read_social_crew_snapshot(uuid,uuid,uuid),public.read_social_crew_share_card(uuid),
  public.list_open_plan_crawls(timestamptz,timestamptz,integer),
  public.list_open_social_crews(timestamptz,timestamptz,text,integer)
  from public,anon,authenticated;
grant execute on function
  public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text),
  public.read_social_crew_snapshot(uuid,uuid,uuid),public.read_social_crew_share_card(uuid),
  public.list_open_plan_crawls(timestamptz,timestamptz,integer),
  public.list_open_social_crews(timestamptz,timestamptz,text,integer)
  to service_role;

commit;
