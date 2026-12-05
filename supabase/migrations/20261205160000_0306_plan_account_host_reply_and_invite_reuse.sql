-- Follows 0304, which is applied and stays as it is. The host account's own
-- invite reply answers a distinct host outcome before it touches a seat or a
-- reply, so the app can say 409 instead of a seat mismatch.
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

commit;
