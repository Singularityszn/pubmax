-- Discards declined replies. It does not restore seats released by a decline.
begin;

delete from public.plan_invite_rsvps where status = 'declined';

alter table public.plan_invite_rsvps
  drop constraint plan_invite_rsvps_status_check,
  add constraint plan_invite_rsvps_status_check check (status in ('going', 'maybe'));

create or replace function public.upsert_plan_invite_rsvp_membership_atomic(
  p_plan_id uuid,
  p_submitter_hash text,
  p_display_name text,
  p_status text,
  p_member_id uuid,
  p_existing_member_id uuid,
  p_member_name text,
  p_member_token_hash text,
  p_member_join_key_hash text,
  p_member_request_hash text,
  p_joined_at timestamptz,
  p_rsvp_ceiling integer
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rsvp public.plan_invite_rsvps%rowtype;
  v_member public.plan_crew_members%rowtype;
  v_host_id uuid;
  v_social_owner_account_id uuid;
  v_is_update boolean := false;
begin
  if p_status not in ('going', 'maybe')
     or char_length(p_display_name) not between 1 and 60
     or char_length(p_member_name) not between 1 and 40
     or p_submitter_hash !~ '^[0-9a-f]{64}$'
     or p_member_token_hash !~ '^[0-9a-f]{64}$'
     or p_member_join_key_hash !~ '^[0-9a-f]{64}$'
     or p_member_request_hash !~ '^[0-9a-f]{64}$'
     or p_rsvp_ceiling < 1 then
    return jsonb_build_object('outcome', 'invalid', 'is_update', false, 'member_id', null);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('plan:join:' || p_plan_id::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('plan:invite-rsvp:' || p_plan_id::text || ':' || p_submitter_hash, 0)
  );

  select social_owner_account_id into v_social_owner_account_id
  from public.plans where id = p_plan_id for update;
  if not found or v_social_owner_account_id is not null then
    return jsonb_build_object('outcome', 'not_found', 'is_update', false, 'member_id', null);
  end if;

  select * into v_rsvp
  from public.plan_invite_rsvps
  where plan_id = p_plan_id and submitter_hash = p_submitter_hash
  for update;
  v_is_update := found;

  if not v_is_update and (
    select count(*) from public.plan_invite_rsvps where plan_id = p_plan_id
  ) >= p_rsvp_ceiling then
    return jsonb_build_object('outcome', 'rsvp_full', 'is_update', false, 'member_id', null);
  end if;

  select id into v_host_id
  from public.plan_crew_members
  where plan_id = p_plan_id and membership_revoked_at is null
  order by joined_at, id
  limit 1;

  if p_existing_member_id is not null then
    if not v_is_update or v_rsvp.member_id is distinct from p_existing_member_id then
      return jsonb_build_object('outcome', 'forbidden', 'is_update', v_is_update, 'member_id', null);
    end if;
    select * into v_member
    from public.plan_crew_members
    where id = p_existing_member_id and plan_id = p_plan_id
    for update;
    if not found or v_member.id = v_host_id then
      return jsonb_build_object('outcome', 'forbidden', 'is_update', v_is_update, 'member_id', null);
    end if;
  end if;

  if p_status = 'going' then
    if p_existing_member_id is null and v_is_update and v_rsvp.member_id is not null then
      select * into v_member
      from public.plan_crew_members
      where id = v_rsvp.member_id and plan_id = p_plan_id
      for update;
    end if;

    if p_existing_member_id is null and v_member.id is null then
      select * into v_member
      from public.plan_crew_members
      where plan_id = p_plan_id and join_key_hash = p_member_join_key_hash
      for update;
    end if;

    if p_existing_member_id is null and v_member.id is not null and v_member.id = v_host_id then
      return jsonb_build_object('outcome', 'invalid', 'is_update', v_is_update, 'member_id', null);
    end if;

    if v_member.id is null or v_member.membership_revoked_at is not null then
      if (
        select count(*) from public.plan_crew_members
        where plan_id = p_plan_id and membership_revoked_at is null
      ) >= 20 then
        return jsonb_build_object('outcome', 'crew_full', 'is_update', v_is_update, 'member_id', null);
      end if;
    end if;

    if v_member.id is null then
      insert into public.plan_crew_members (
        id,
        plan_id,
        name,
        token_hash,
        status,
        joined_at,
        updated_at,
        can_collaborate,
        join_key_hash,
        join_request_hash
      ) values (
        p_member_id,
        p_plan_id,
        p_member_name,
        p_member_token_hash,
        'in',
        p_joined_at,
        p_joined_at,
        false,
        p_member_join_key_hash,
        p_member_request_hash
      )
      returning * into v_member;
    elsif p_existing_member_id is null then
      update public.plan_crew_members
      set name = p_member_name,
          status = 'in',
          token_hash = p_member_token_hash,
          membership_revoked_at = null,
          join_key_hash = p_member_join_key_hash,
          join_request_hash = p_member_request_hash,
          updated_at = p_joined_at
      where id = v_member.id
      returning * into v_member;
    end if;
  else
    if v_is_update and v_rsvp.member_id is not null then
      update public.plan_invite_rsvps
      set status = 'maybe', member_id = null, updated_at = p_joined_at
      where id = v_rsvp.id;
      update public.plan_crew_members
      set membership_revoked_at = p_joined_at,
          token_hash = encode(extensions.gen_random_bytes(32), 'hex'),
          updated_at = p_joined_at
      where id = v_rsvp.member_id
        and plan_id = p_plan_id
        and id <> v_host_id
        and membership_revoked_at is null;
    end if;
    v_member.id := null;
  end if;

  insert into public.plan_invite_rsvps (
    plan_id,
    submitter_hash,
    display_name,
    status,
    member_id,
    updated_at
  ) values (
    p_plan_id,
    p_submitter_hash,
    p_display_name,
    p_status,
    v_member.id,
    p_joined_at
  )
  on conflict (plan_id, submitter_hash) do update
  set display_name = excluded.display_name,
      status = excluded.status,
      member_id = excluded.member_id,
      updated_at = excluded.updated_at;

  return jsonb_build_object(
    'outcome', 'saved',
    'is_update', v_is_update,
    'member_id', v_member.id
  );
end;
$$;

commit;
