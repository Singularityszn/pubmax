-- Rollback permanently discards crawl tags, welcome flags, and account opt-ins.
-- Existing plans, membership, and private see-again choices remain unchanged.
begin;
drop trigger clear_new_people_opt_in on public.private_social_accounts;
drop function pubmax_private.clear_new_people_opt_in();
drop function public.open_social_crew_with_plan_atomic(uuid,uuid,text,integer,text,text,text,text,text[],boolean);
create or replace function public.read_social_crew_open_crawl(p_crew_id uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select jsonb_build_object(
    'capacity', crew.capacity,
    'meetingVenueId', crew.meeting_venue_id,
    'meetingVenueName', meeting.venue_name,
    'description', crew.description
  )
  from public.social_crews crew
  join lateral (
    select stop.venue_name
    from public.plan_stops stop
    where stop.plan_id=crew.plan_id and stop.venue_id=crew.meeting_venue_id
    order by stop.position
    limit 1
  ) meeting on true
  where crew.id=p_crew_id and crew.capacity is not null;
$$;

create or replace function public.list_open_plan_crawls(p_from timestamptz,p_until timestamptz,p_limit integer)
returns jsonb language sql stable security definer set search_path=''
as $$
  select coalesce(jsonb_agg(pubmax_private.with_crawl_occupied_places(crawl) order by position),'[]'::jsonb)
  from jsonb_array_elements(pubmax_private.list_open_plan_crawls(p_from,p_until,p_limit))
    with ordinality as item(crawl,position);
$$;

alter table public.social_crews drop column vibe_tags, drop column new_faces_welcome;
alter table public.private_social_accounts drop column open_to_new_people;
commit;
