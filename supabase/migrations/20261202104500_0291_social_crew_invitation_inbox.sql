begin;

create function public.read_social_crew_pending_invitations(
  p_viewer_user_id uuid,
  p_crew_id uuid default null,
  p_invitation_id uuid default null
) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(item.data order by item.created_at desc, item.id desc), '[]'::jsonb)
  from (
    select invitation.id, invitation.created_at, jsonb_build_object(
      'crewId', invitation.crew_id,
      'invitationId', invitation.id,
      'title', admission.data->>'title',
      'hostHandle', admission.data->>'hostHandle'
    ) as data
    from public.private_social_accounts recipient
    join public.social_crew_invitations invitation on invitation.target_account_id = recipient.id
    join public.social_crews crew on crew.id = invitation.crew_id
    join public.social_crew_members inviter on inviter.id = invitation.invited_by_member_id
      and inviter.crew_id = crew.id and inviter.state = 'active'
    cross join lateral (
      select public.read_crawl_admission(crew.id, recipient.id, null, invitation.id) as data
    ) admission
    where recipient.supabase_user_id = p_viewer_user_id and recipient.ownership_state = 'active'
      and invitation.state = 'pending' and invitation.expires_at > now()
      and (p_crew_id is null or crew.id = p_crew_id)
      and (p_invitation_id is null or invitation.id = p_invitation_id)
      and public._social_crew_plan_expiry(crew.id) is not null
      and public._social_crew_member_role(crew.id, inviter.social_account_id) in ('owner', 'cohost')
      and public._social_crew_member_role(crew.id, recipient.id) is null
      and public._social_crew_relationship_between_accounts(recipient.id, crew.owner_account_id) = 'mutual'
      and admission.data->>'joinRequestState' = 'none'
    order by invitation.created_at desc, invitation.id desc
    limit 100
  ) item;
$$;

revoke all on function public.read_social_crew_pending_invitations(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.read_social_crew_pending_invitations(uuid, uuid, uuid)
  to service_role;

commit;
