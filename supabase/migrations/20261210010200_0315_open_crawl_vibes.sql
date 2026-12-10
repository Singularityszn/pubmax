-- Crawl tags are public. The account opt-in is private and defaults off.
-- Authoring only. Apply separately on the captain's explicit instruction.
begin;

alter table public.social_crews
  add column vibe_tags text[] not null default '{}',
  add column new_faces_welcome boolean not null default false,
  add constraint social_crews_vibe_tags_check check (
    cardinality(vibe_tags) <= 3 and array_position(vibe_tags, null) is null and
    vibe_tags <@ array['lively','quiet','sports','quiz','music','alcohol-free-friendly','coffee-start','bender']::text[]
  );
alter table public.private_social_accounts
  add column open_to_new_people boolean not null default false;

-- Account removal retains a safety tombstone, not the person's opt-in.
create function pubmax_private.clear_new_people_opt_in()
returns trigger language plpgsql set search_path=''
as $$
begin
  if new.ownership_state <> 'active' then new.open_to_new_people := false; end if;
  return new;
end;
$$;
revoke all on function pubmax_private.clear_new_people_opt_in() from public,anon,authenticated,service_role;
create trigger clear_new_people_opt_in before update of ownership_state on public.private_social_accounts
  for each row execute function pubmax_private.clear_new_people_opt_in();

-- Preserve the existing host authority, seat capacity, and replay transaction.
create function public.open_social_crew_with_plan_atomic(
  p_actor_account_id uuid,p_plan_id uuid,p_host_token_hash text,
  p_capacity integer,p_meeting_venue_id text,p_description text,
  p_idempotency_key text,p_payload_digest text,p_tags text[],p_new_faces_welcome boolean
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_response jsonb;
begin
  if p_tags is null or cardinality(p_tags)>3 or array_position(p_tags,null) is not null
    or not (p_tags <@ array['lively','quiet','sports','quiz','music','alcohol-free-friendly','coffee-start','bender']::text[])
    or cardinality(p_tags) <> (select count(distinct tag) from unnest(p_tags) tag)
    or p_new_faces_welcome is null then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if p_new_faces_welcome and not exists (
    select 1 from public.private_social_accounts
    where id=p_actor_account_id and ownership_state='active' and open_to_new_people
  ) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  v_response:=public.open_social_crew_with_plan_atomic(
    p_actor_account_id,p_plan_id,p_host_token_hash,p_capacity,p_meeting_venue_id,p_description,
    p_idempotency_key,p_payload_digest
  );
  if coalesce((v_response->>'ok')::boolean,false) and v_response->>'code' is distinct from 'replayed' then
    update public.social_crews set vibe_tags=p_tags,new_faces_welcome=p_new_faces_welcome
      where id=(v_response->>'crew_id')::uuid and owner_account_id=p_actor_account_id;
  end if;
  return v_response;
end;
$$;
revoke all on function public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text,text[],boolean)
  from public,anon,authenticated;
grant execute on function public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text,text[],boolean)
  to service_role;

create or replace function public.read_social_crew_open_crawl(p_crew_id uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select jsonb_build_object(
    'capacity',crew.capacity,'meetingVenueId',crew.meeting_venue_id,
    'meetingVenueName',meeting.venue_name,'description',crew.description,
    'tags',crew.vibe_tags,'newFacesWelcome',crew.new_faces_welcome and account.open_to_new_people and account.ownership_state='active'
  ) from public.social_crews crew
  join public.private_social_accounts account on account.id=crew.owner_account_id
  join lateral (
    select stop.venue_name from public.plan_stops stop
    where stop.plan_id=crew.plan_id and stop.venue_id=crew.meeting_venue_id
    order by stop.position limit 1
  ) meeting on true
  where crew.id=p_crew_id and crew.capacity is not null;
$$;

create or replace function public.list_open_plan_crawls(p_from timestamptz,p_until timestamptz,p_limit integer)
returns jsonb language sql stable security definer set search_path=''
as $$
  select coalesce(jsonb_agg(pubmax_private.with_crawl_occupied_places(crawl) ||
    jsonb_build_object('tags',crew.vibe_tags,'newFacesWelcome',crew.new_faces_welcome and account.open_to_new_people and account.ownership_state='active')
    order by position),'[]'::jsonb)
  from jsonb_array_elements(pubmax_private.list_open_plan_crawls(p_from,p_until,p_limit))
    with ordinality as item(crawl,position)
  join public.social_crews crew on crew.id=(crawl->>'crewId')::uuid
  join public.private_social_accounts account on account.id=crew.owner_account_id;
$$;
commit;
