begin;

alter table public.notifications
  drop constraint notifications_kind_chk,
  add constraint notifications_kind_chk check (kind in (
    'follow', 'reaction', 'comment', 'crawl_save', 'crew_join_request', 'crew_join_accepted',
    'rsvp_going'
  ));

create function public.save_plan_invite_rsvp_reply(
  p_plan_id uuid, p_submitter_hash text, p_display_name text, p_status text,
  p_member_id uuid, p_existing_member_id uuid, p_member_name text,
  p_member_token_hash text, p_member_join_key_hash text, p_member_request_hash text,
  p_joined_at timestamptz, p_rsvp_ceiling integer
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_previous_status text;
  v_result jsonb;
begin
  -- Match the membership writer's first lock. The prior status and write
  -- must share the lock so concurrent copies of a reply notify once.
  perform pg_advisory_xact_lock(hashtextextended('plan:join:' || p_plan_id::text, 0));
  select status into v_previous_status
    from public.plan_invite_rsvps
    where plan_id = p_plan_id and submitter_hash = p_submitter_hash;

  v_result := public.upsert_plan_invite_rsvp_membership_atomic(
    p_plan_id, p_submitter_hash, p_display_name, p_status,
    p_member_id, p_existing_member_id, p_member_name,
    p_member_token_hash, p_member_join_key_hash, p_member_request_hash,
    p_joined_at, p_rsvp_ceiling
  );

  return v_result || jsonb_build_object(
    'status_changed', v_result->>'outcome' = 'saved' and v_previous_status is distinct from p_status,
    'previous_status', v_previous_status
  );
end;
$$;

revoke all on function public.save_plan_invite_rsvp_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer)
  from public, anon, authenticated;
grant execute on function public.save_plan_invite_rsvp_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer)
  to service_role;

create function public.plan_push_account_web_targets(p_user_id uuid)
returns table(token text) language sql security definer set search_path = ''
as $$
  select binding.token
    from public.plan_push_owners binding
    join auth.sessions session on session.id = binding.session_id
      and session.user_id = binding.user_id
      and (session.not_after is null or session.not_after > now())
    where binding.user_id = p_user_id and binding.platform = 'web' and binding.token is not null;
$$;

revoke all on function public.plan_push_account_web_targets(uuid) from public, anon, authenticated;
grant execute on function public.plan_push_account_web_targets(uuid) to service_role;

commit;
