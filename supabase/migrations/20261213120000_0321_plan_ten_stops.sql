-- 0321: a Plan holds up to ten stops (was six).
-- Stop positions run 0 to 9 in plan_stops, plan_actions and plan_completions.
-- replace_plan_route_atomic and decide_plan_route_proposal_atomic take 1 to 10 stops.
-- add_plan_action_idempotent_atomic takes a stop position 0 to 9.
-- _0075_create_plan_recap_atomic takes 1 to 10 recap stops.
-- Each function body is its current definition with only that bound changed.
-- Deploy order: apply this migration first, then deploy the app that offers seven to ten stops.
begin;

alter table public.plan_stops drop constraint plan_stops_position_check;
alter table public.plan_stops
  add constraint plan_stops_position_check check (position between 0 and 9) not valid;
alter table public.plan_stops validate constraint plan_stops_position_check;

alter table public.plan_actions drop constraint plan_actions_stop_position_check;
alter table public.plan_actions
  add constraint plan_actions_stop_position_check
  check (stop_position is null or stop_position between 0 and 9) not valid;
alter table public.plan_actions validate constraint plan_actions_stop_position_check;

alter table public.plan_completions drop constraint plan_completions_qualifying_arrival_shape;
alter table public.plan_completions
  add constraint plan_completions_qualifying_arrival_shape check (
    (qualifying_arrival_action_id is null
      and qualifying_arrival_stop_position is null
      and qualifying_arrival_at is null)
    or
    (qualifying_arrival_action_id is not null
      and qualifying_arrival_stop_position between 0 and 9
      and qualifying_arrival_at is not null)
  ) not valid;
alter table public.plan_completions validate constraint plan_completions_qualifying_arrival_shape;

CREATE OR REPLACE FUNCTION public.replace_plan_route_atomic(p_plan_id uuid, p_token_hash text, p_expected_route_revision integer, p_stops jsonb, p_context jsonb, p_grounded_upgrade boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_plan public.plans%rowtype;
  creator_id uuid;
  first_stop text;
begin
  if public._social_plan_is_bound(p_plan_id) then return 'not_found'; end if;
  select * into current_plan from public.plans where id = p_plan_id for update;
  if not found then return 'not_found'; end if;

  select member.id into creator_id
  from public.plan_crew_members member
  where member.plan_id = p_plan_id and member.membership_revoked_at is null
  order by member.joined_at, member.id
  limit 1 for share;
  if creator_id is null or not exists (
    select 1 from public.plan_crew_members
    where id = creator_id and token_hash = p_token_hash
  ) then return 'forbidden'; end if;

  if current_plan.status in ('completed', 'abandoned') then return 'invalid'; end if;
  if current_plan.route_revision <> p_expected_route_revision then return 'conflict'; end if;
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) not between 1 and 10 then return 'invalid'; end if;
  if exists (
    select 1
    from jsonb_array_elements(p_stops) item
    where coalesce(item->>'venueId', '') = '' or coalesce(item->>'venueName', '') = ''
  ) or (select count(distinct item->>'venueId') from jsonb_array_elements(p_stops) item) <> jsonb_array_length(p_stops) then
    return 'invalid';
  end if;

  first_stop := p_stops->0->>'venueId';
  if current_plan.anchor_venue_id is not null
     and (not p_grounded_upgrade or first_stop <> current_plan.anchor_venue_id) then
    return 'forbidden';
  end if;

  if exists (
    select 1 from public.plan_stops s where s.plan_id=p_plan_id
      and s.position <= (select max(a.stop_position) from public.plan_actions a
        where a.plan_id=p_plan_id and a.type in ('arrived','skipped'))
      and not exists (select 1 from jsonb_array_elements(p_stops) with ordinality item(value, ordinality)
        where item.value->>'venueId'=s.venue_id and item.ordinality-1=s.position)
  ) then return 'conflict'; end if;

  delete from public.plan_stops where plan_id = p_plan_id;
  insert into public.plan_stops (plan_id, venue_id, venue_name, position, selected_drink_price_evidence)
  select p_plan_id, item.value->>'venueId', item.value->>'venueName', item.ordinality - 1,
    case
      when coalesce(p_context, current_plan.night_context)->>'zeroProof' = 'true'
        or item.value->'selectedDrinkPriceEvidence'->>'category'
          is distinct from coalesce(p_context, current_plan.night_context)->>'drinkCategory'
      then null
      else item.value->'selectedDrinkPriceEvidence'
    end
  from jsonb_array_elements(p_stops) with ordinality as item(value, ordinality);
  update public.plans
  set route_revision = route_revision + 1,
      night_context = coalesce(p_context, night_context),
      plan_outcome = case when anchor_venue_id is not null then 'route' else plan_outcome end,
      route_ready_at = case when anchor_venue_id is not null then coalesce(route_ready_at, now()) else route_ready_at end
  where id = p_plan_id;
  return 'ok';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.decide_plan_route_proposal_atomic(p_plan_id uuid, p_proposal_id uuid, p_token_hash text, p_decision text, p_idempotency_key text, p_decided_at timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_host_hash text;
  v_proposal public.plan_route_proposals%rowtype;
  v_revision integer;
  v_status text;
  v_context jsonb;
  v_anchor text;
  v_anchor_source text;
  v_social_owner uuid;
  v_current_unresolved jsonb;
  v_stop_count integer;
  v_start_time timestamptz;
  v_first_stop text;
begin
  if public._social_plan_is_bound(p_plan_id) then return 'not_found'; end if;
  if p_decision not in ('accepted', 'rejected') then return 'invalid'; end if;

  select route_revision,status,night_context,anchor_venue_id,anchor_source,social_owner_account_id,start_time
    into v_revision,v_status,v_context,v_anchor,v_anchor_source,v_social_owner,v_start_time
    from public.plans where id=p_plan_id for update;
  if not found or v_social_owner is not null then return 'not_found'; end if;

  select token_hash into v_host_hash
  from public.plan_crew_members
  where plan_id = p_plan_id and membership_revoked_at is null
  order by joined_at, id
  limit 1 for share;
  if v_host_hash is null or v_host_hash <> p_token_hash then return 'forbidden'; end if;

  select * into v_proposal
  from public.plan_route_proposals
  where id = p_proposal_id and plan_id = p_plan_id
  for update;
  if not found then return 'not_found'; end if;
  if v_proposal.status = p_decision and v_proposal.decision_idempotency_key = p_idempotency_key then return 'already_decided'; end if;
  if v_proposal.status <> 'pending' then return 'conflict'; end if;

  v_stop_count := jsonb_array_length(v_proposal.stops);
  if p_decision = 'accepted' then
    if v_status in ('completed','abandoned') then return 'invalid'; end if;
    select venue_id into v_first_stop from public.plan_stops where plan_id=p_plan_id order by position limit 1;
    if v_proposal.baseline_start_time is not null and
      (v_proposal.baseline_start_time is distinct from v_start_time
       or v_proposal.baseline_first_stop_id is distinct from v_first_stop) then return 'start_changed'; end if;
    if v_revision <> v_proposal.expected_route_revision then return 'conflict'; end if;
    if v_proposal.grounding_proof is not null and
      (v_proposal.grounding_expires_at is null or v_proposal.grounding_expires_at <= clock_timestamp()) then return 'expired'; end if;
    if v_anchor is not null and (
      v_proposal.grounding_proof is null
      or v_proposal.grounding_anchor_venue_id is distinct from v_anchor
      or v_proposal.grounding_anchor_source is distinct from v_anchor_source
      or v_proposal.stops->0->>'venueId' is distinct from v_anchor
    ) then return 'forbidden'; end if;
    if exists (
      select 1 from public.plan_stops s where s.plan_id=p_plan_id
        and s.position <= (select max(a.stop_position) from public.plan_actions a
          where a.plan_id=p_plan_id and a.type in ('arrived','skipped'))
        and not exists (select 1 from jsonb_array_elements(v_proposal.stops) item
          where item->>'venueId'=s.venue_id and item->>'position'=s.position::text)
    ) then return 'conflict'; end if;
    if v_stop_count not between 1 and 10 then return 'invalid'; end if;
    if (
      select count(distinct item->>'venueId') <> v_stop_count
        or count(distinct item->>'position') <> v_stop_count
        or count(*) filter (
          where nullif(btrim(item->>'venueId'), '') is null
             or nullif(btrim(item->>'venueName'), '') is null
             or not exists (
               select 1 from generate_series(0, v_stop_count - 1) position
               where position::text = item->>'position'
             )
        ) > 0
      from jsonb_array_elements(v_proposal.stops) item
    ) then return 'invalid'; end if;

    select coalesce(jsonb_agg(constraint_row.id::text), '[]'::jsonb) into v_current_unresolved
    from public.plan_constraints constraint_row
    where constraint_row.plan_id = p_plan_id
      and constraint_row.priority = 'required'
      and not coalesce((
        constraint_row.resolution_evidence->>'proposalId' = p_proposal_id::text
        and constraint_row.resolution_evidence->'routeRevision' = to_jsonb(v_proposal.expected_route_revision)
        and (
          select count(distinct source->>'venueId')
          from jsonb_array_elements(coalesce(constraint_row.resolution_evidence->'sources', '[]'::jsonb)) source
          where exists (
            select 1 from jsonb_array_elements(v_proposal.stops) stop
            where stop->>'venueId' = source->>'venueId'
          )
        ) = v_stop_count
      ), false);
    update public.plan_route_proposals set unresolved_constraint_ids = v_current_unresolved where id = p_proposal_id;
    if jsonb_array_length(v_current_unresolved) > 0 then return 'constraints_unresolved'; end if;


    delete from public.plan_stops where plan_id = p_plan_id;
    insert into public.plan_stops (plan_id, venue_id, venue_name, position, selected_drink_price_evidence)
    select p_plan_id, item->>'venueId', item->>'venueName', (item->>'position')::integer,
      case
        when v_context->>'zeroProof' = 'true'
          or item->'selectedDrinkPriceEvidence'->>'category'
            is distinct from v_context->>'drinkCategory'
        then null
        else item->'selectedDrinkPriceEvidence'
      end
    from jsonb_array_elements(v_proposal.stops) item;
    update public.plans set route_revision = route_revision + 1,
      plan_outcome = case when anchor_venue_id is not null then 'route' else plan_outcome end,
      route_ready_at = case when anchor_venue_id is not null then coalesce(route_ready_at,now()) else route_ready_at end
      where id = p_plan_id;
  end if;

  update public.plan_route_proposals
  set status = p_decision, decision_idempotency_key = p_idempotency_key, decided_at = p_decided_at
  where id = p_proposal_id;
  return 'decided';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.add_plan_action_idempotent_atomic(p_plan_id uuid, p_token_hash text, p_action_id uuid, p_type text, p_stop_position integer, p_idempotency_key_hash text, p_request_hash text, p_created_at timestamp with time zone, p_expected_route_revision integer DEFAULT NULL::integer, p_venue_id text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.plan_crew_members%rowtype;
declare existing_action public.plan_actions%rowtype;
declare host_id uuid;
declare current_revision integer;
declare current_status text;
begin
  perform pg_advisory_xact_lock(hashtextextended('plan:action:' || p_plan_id::text || ':' || p_idempotency_key_hash, 0));
  select route_revision, status into current_revision, current_status from public.plans
    where id = p_plan_id and social_owner_account_id is null for update;
  if not found then return 'not_found'; end if;
  select * into actor from public.plan_crew_members where plan_id = p_plan_id and token_hash = p_token_hash and membership_revoked_at is null for share;
  if not found then return 'forbidden'; end if;
  select id into host_id from public.plan_crew_members where plan_id = p_plan_id and membership_revoked_at is null order by joined_at, id limit 1;
  if not actor.can_collaborate and actor.id <> host_id then return 'forbidden'; end if;
  if p_type = 'swapped' and actor.id <> host_id then return 'forbidden'; end if;
  if p_type not in ('arrived', 'skipped', 'swapped') or p_stop_position not between 0 and 9 then return 'invalid'; end if;

  select * into existing_action from public.plan_actions
  where plan_id = p_plan_id and actor_member_id = actor.id and idempotency_key_hash = p_idempotency_key_hash for update;
  if found then
    if existing_action.request_hash = p_request_hash and existing_action.id = p_action_id then return 'replayed'; end if;
    return 'conflict';
  end if;
  -- 0231: an ended Plan takes no new action. A replay of an action it took before it ended still answers above.
  if current_status in ('completed', 'abandoned') then return 'closed'; end if;

  if p_expected_route_revision is not null or p_venue_id is not null then
    if p_expected_route_revision is null or p_expected_route_revision < 1 or nullif(btrim(p_venue_id),'') is null then return 'invalid'; end if;
    if p_expected_route_revision <> current_revision or not exists (
      select 1 from public.plan_stops where plan_id=p_plan_id and position=p_stop_position and venue_id=p_venue_id
    ) then return 'conflict'; end if;
  end if;
  if not exists (select 1 from public.plan_stops where plan_id=p_plan_id and position=p_stop_position) then return 'invalid'; end if;

  insert into public.plan_actions
    (id, plan_id, actor_member_id, type, stop_position, created_at, idempotency_key_hash, request_hash, route_revision, venue_id)
  values
    (p_action_id, p_plan_id, actor.id, p_type, p_stop_position, p_created_at, p_idempotency_key_hash, p_request_hash, p_expected_route_revision, p_venue_id);
  update public.plans set status = 'active' where id = p_plan_id and status in ('draft', 'ready');
  return 'applied';
end;
$function$
;

CREATE OR REPLACE FUNCTION public._0075_create_plan_recap_atomic(p_owner_id uuid, p_completion_id uuid, p_title text, p_completed_at timestamp with time zone, p_stops jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_memory_id uuid;
  v_completion public.plan_completions%rowtype;
  v_stop jsonb;
  v_position integer;
  v_canonical jsonb;
  v_moment_id uuid;
begin
  if p_title is null or char_length(p_title) not between 1 and 120
    or jsonb_typeof(p_stops) <> 'array'
    or jsonb_array_length(p_stops) not between 1 and 10 then
    return null;
  end if;

  select * into v_completion
  from public.plan_completions
  where id = p_completion_id;
  if not found or v_completion.completed_at <> p_completed_at then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text || ':' || p_completion_id::text, 0));
  select id into v_memory_id
  from public.night_memories
  where owner_id = p_owner_id and plan_completion_id = p_completion_id;

  if v_memory_id is null then
    v_memory_id := gen_random_uuid();
    insert into public.night_memories (id, owner_id, title, plan_completion_id, visibility)
    values (v_memory_id, p_owner_id, p_title, p_completion_id, 'private');
  else
    update public.night_memories set title = p_title, updated_at = now() where id = v_memory_id;
  end if;

  for v_stop in select value from jsonb_array_elements(p_stops)
  loop
    v_position := (v_stop ->> 'position')::integer;
    v_canonical := v_completion.route_snapshot -> v_position;
    if v_position < 0
      or v_canonical is null
      or v_stop ->> 'venueId' is distinct from v_canonical ->> 'venueId'
      or char_length(coalesce(v_stop ->> 'caption', '')) > 500 then
      raise exception 'invalid canonical recap stop';
    end if;
    v_moment_id := (
      substr(md5(v_memory_id::text || ':plan-stop:' || v_position::text), 1, 8) || '-' ||
      substr(md5(v_memory_id::text || ':plan-stop:' || v_position::text), 9, 4) || '-4' ||
      substr(md5(v_memory_id::text || ':plan-stop:' || v_position::text), 14, 3) || '-a' ||
      substr(md5(v_memory_id::text || ':plan-stop:' || v_position::text), 18, 3) || '-' ||
      substr(md5(v_memory_id::text || ':plan-stop:' || v_position::text), 21, 12)
    )::uuid;
    insert into public.night_moments (
      id, memory_id, owner_id, kind, caption, venue_id, occurred_at, visibility
    ) values (
      v_moment_id, v_memory_id, p_owner_id, 'venue', coalesce(v_stop ->> 'caption', ''),
      v_stop ->> 'venueId', p_completed_at, 'private'
    )
    on conflict (id) do update set
      caption = excluded.caption,
      venue_id = excluded.venue_id,
      occurred_at = excluded.occurred_at;
  end loop;
  return v_memory_id;
end;
$function$;

commit;
