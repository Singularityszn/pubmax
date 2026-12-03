-- Reservations stop counting once this rolls back. Seats already taken stay Crew memberships.
begin;

drop function public._activate_social_crew_member(uuid,uuid);
alter function pubmax_private._activate_social_crew_member(uuid,uuid) set schema public;
drop function public.read_social_crew_snapshot(uuid,uuid,uuid);
alter function pubmax_private.read_social_crew_snapshot(uuid,uuid,uuid) set schema public;
drop function public.read_social_crew_share_card(uuid);
alter function pubmax_private.read_social_crew_share_card(uuid) set schema public;
drop function public.list_open_plan_crawls(timestamptz,timestamptz,integer);
alter function pubmax_private.list_open_plan_crawls(timestamptz,timestamptz,integer) set schema public;
drop function public.list_open_social_crews(timestamptz,timestamptz,text,integer);
alter function pubmax_private.list_open_social_crews(timestamptz,timestamptz,text,integer) set schema public;

drop function public.open_crawl_seat_for_token(uuid,text);
drop table pubmax_private.open_crawl_seat_tokens;
drop function public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text);
alter function pubmax_private.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text) set schema public;
drop function public.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid);
alter function pubmax_private.request_social_crew_join_with_invite_atomic(uuid,uuid,text,text,text,text,uuid) set schema public;
drop function public.claim_plan_membership(uuid,uuid,uuid);
alter function pubmax_private.claim_plan_membership(uuid,uuid,uuid) set schema public;
drop function public.remove_social_crew_member_atomic(uuid,uuid,uuid,text,text);
alter function pubmax_private.remove_social_crew_member_atomic(uuid,uuid,uuid,text,text) set schema public;

create or replace function public.update_crawl_admission_atomic(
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

drop function pubmax_private.with_crawl_occupied_places(jsonb);
drop function pubmax_private.crawl_occupied_places(uuid);
drop function pubmax_private.open_crawl_invite_seats(uuid);

commit;
