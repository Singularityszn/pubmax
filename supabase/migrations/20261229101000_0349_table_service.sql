-- The waiting list holds a party size and a ticket, never a guest's details.
begin;

create table pubmax_private.table_service (
  venue_id text primary key,
  claim_id uuid references public.venue_operators(id) on delete set null,
  revision integer not null default 0 check (revision>=0)
);
create index table_service_claim on pubmax_private.table_service(claim_id) where claim_id is not null;

-- For a refusal keep only the opaque retry UUID until the last valid London booking day ends.
-- An open attempt binds the original audience for the provider's one-day retry window.
create table pubmax_private.table_request_attempts (
  id uuid primary key,
  audience text check (audience ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create index table_request_attempts_expiry on pubmax_private.table_request_attempts(expires_at);
alter table pubmax_private.table_request_attempts enable row level security;
revoke all on pubmax_private.table_request_attempts from public,anon,authenticated,service_role;

create function pubmax_private.table_requests_open(p_venues text[]) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from public.venue_areas where venue_id=any(p_venues) and seats>=6)
    and exists(select from pubmax_private.table_service s join public.venue_operators c on c.id=s.claim_id
    where s.venue_id=p_venues[1] and c.verification_state='verified' and c.id=(select o.id from public.venue_operators o
      where o.account_id=c.account_id and o.venue_id=any(p_venues) order by array_position(p_venues,o.venue_id) limit 1))
$$;
revoke all on function pubmax_private.table_requests_open(text[]) from public,anon,authenticated;

-- A revoked claim can be filed again with the same id. End its opt-in at revocation.
create function pubmax_private.end_table_opt_in() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and new.verification_state='verified'
    and (new.account_id,new.venue_id)=(old.account_id,old.venue_id) then return new; end if;
  update pubmax_private.table_service set claim_id=null,revision=revision+1 where claim_id=old.id;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function pubmax_private.end_table_opt_in() from public,anon,authenticated;
create trigger end_table_opt_in before update or delete on public.venue_operators
  for each row when (old.verification_state='verified') execute function pubmax_private.end_table_opt_in();

create table pubmax_private.walk_ins (
  id uuid primary key,
  venue_id text not null,
  seats integer not null check (seats between 1 and 20),
  joined_at timestamptz not null default now(),
  area_id uuid,
  seated_at timestamptz,
  closed_at timestamptz,
  check ((area_id is null) = (seated_at is null))
);
create index walk_ins_venue on pubmax_private.walk_ins (venue_id,joined_at);
create index walk_ins_area on pubmax_private.walk_ins (area_id,seated_at) where closed_at is null;
alter table pubmax_private.table_service enable row level security;
alter table pubmax_private.walk_ins enable row level security;
revoke all on pubmax_private.table_service, pubmax_private.walk_ins from public,anon,authenticated,service_role;

-- Pre-existing accepted rows and area assignments are private notes, even if there is room.
alter table public.table_requests add column reservation_confirmed boolean not null default false,
  -- Subsequent edits to the screening programme cannot change a promised slot.
  add column reservation_until timestamptz,
  add column reservation_revision integer not null default 0 check (reservation_revision>=0),
  drop constraint table_requests_outcome_check,
  add constraint table_requests_outcome_check check (outcome in ('accepted','declined','came','missed','waitlisted','cancelled'));

-- Lock the effective claim until commit. A pending or revoked current claim supersedes a verified former id.
create function pubmax_private.table_operator(p_venues text[], p_operator text) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  -- A claim inserted under the canonical id also takes this lock (0348).
  perform pg_advisory_xact_lock_shared(hashtextextended(p_operator,34801));
  select case when verification_state='verified' then id end into v_id
  from public.venue_operators where account_id=p_operator and venue_id=any(p_venues)
  order by array_position(p_venues,venue_id) limit 1 for share;
  return v_id;
end $$;
revoke all on function pubmax_private.table_operator(text[],text) from public,anon,authenticated,service_role;

drop function public.answer_table_request(uuid,text[],text,text);
create function public.answer_table_request(
  p_id uuid, p_venue_ids text[], p_from text, p_to text, p_revision integer, p_operator text
) returns setof public.table_requests
language sql security definer set search_path = '' as $$
  update public.table_requests
  set outcome = p_to, outcome_at = now(),
    area_id = case when p_to in ('accepted','came') then area_id else null end
  where id = p_id and venue_id = any (p_venue_ids) and delivery = 'emailed'
    and (select pubmax_private.table_operator(p_venue_ids,p_operator)) is not null
    and reservation_revision=p_revision and outcome is not distinct from p_from and outcome is distinct from 'cancelled'
    and (p_to in ('accepted','declined','waitlisted','cancelled')
      or (p_to in ('came','missed') and outcome is distinct from 'declined'
        and (requested_date+requested_time) at time zone 'Europe/London' <= clock_timestamp()))
  returning *;
$$;

drop function public.hold_table_request(uuid,text[],uuid,uuid);
create function public.hold_table_request(
  p_id uuid, p_venue_ids text[], p_from uuid, p_area_id uuid, p_revision integer, p_operator text
) returns setof public.table_requests
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('pubmaxx.table_venues', p_venue_ids::text, true);
  return query update public.table_requests r
  set area_id = p_area_id
  where r.id = p_id and r.venue_id = any (p_venue_ids) and r.delivery = 'emailed'
    and (select pubmax_private.table_operator(p_venue_ids,p_operator)) is not null
    and r.reservation_revision=p_revision and r.outcome in ('accepted', 'came')
    and r.area_id is not distinct from p_from
    and p_area_id is distinct from p_from
    and (p_area_id is null or exists (
      select 1 from public.venue_areas a where a.id = p_area_id and a.venue_id = any (p_venue_ids)))
  returning r.*;
end $$;
revoke all on function public.answer_table_request(uuid,text[],text,text,integer,text),
  public.hold_table_request(uuid,text[],uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.answer_table_request(uuid,text[],text,text,integer,text),
  public.hold_table_request(uuid,text[],uuid,uuid,integer,text) to service_role;

create function pubmax_private.active_walk_in(joined_at timestamptz,seated_at timestamptz,closed_at timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select closed_at is null and case when seated_at is null
    then joined_at>now()-interval '4 hours' else seated_at>now()-interval '2 hours' end
$$;
revoke all on function pubmax_private.active_walk_in(timestamptz,timestamptz,timestamptz) from public,anon,authenticated;

-- The same peak occupancy calculation serves walk-ins, ordinary groups and hosted outings.
create or replace function pubmax_private.outing_table_free(p_area uuid,p_start timestamptz,p_end timestamptz,
  p_venues text[],p_except uuid,p_ordinary uuid default null)
returns integer language sql stable set search_path = '' as $$
  with stays as (
    select d.starts_at as arrival,to_timestamp((d.info->>'end')::double precision/1000) as departure,d.table_size as seats
      from pubmax_private.outing_dates d where d.table_area=p_area and d.table_id is distinct from p_except
        and d.starts_at < p_end and (d.table_status='accepted' or d.table_status='held' and d.starts_at>now())
    union all
    select t.arrival,coalesce(r.reservation_until,pubmax_private.ordinary_table_end(t.arrival,p_venues)),r.party_size
      from public.table_requests r
      cross join lateral (select (r.requested_date+r.requested_time) at time zone 'Europe/London' as arrival) t
      where r.area_id=p_area and r.id is distinct from p_ordinary and r.outcome in ('accepted','came')
        and t.arrival < p_end and t.arrival > p_start - interval '3 hours'
    union all
    select w.seated_at,w.seated_at+interval '2 hours',w.seats from pubmax_private.walk_ins w
      where w.area_id=p_area and w.closed_at is null and w.seated_at<p_end and w.seated_at>p_start-interval '2 hours'
  ), remaining as (
    select greatest(arrival,p_start,now()) as arrival,departure,seats from stays where departure>greatest(p_start,now())
  ), changes as (
    select arrival as at_time,seats from remaining
    union all select departure,-seats from remaining
  ), occupancy as (select sum(seats) over (order by at_time) as occupied from changes)
  select coalesce((select greatest(0,a.seats-coalesce((select max(occupied) from occupancy),0))::integer
    from public.venue_areas a where a.id=p_area and a.venue_id=any(p_venues) and a.state='free' and a.seats is not null),0)
$$;

-- Existing hold/reassign calls also have to use the same lock as hosted groups.
create function pubmax_private.check_table_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  a public.venue_areas;
  arrival timestamptz;
  venues text[];
begin
  if new.area_id is null or new.outcome is distinct from 'accepted' then new.reservation_confirmed:=false; end if;
  if tg_op='UPDATE' and (new.area_id,new.outcome,new.reservation_confirmed)
    is distinct from (old.area_id,old.outcome,old.reservation_confirmed) then
    new.reservation_revision:=old.reservation_revision+1;
  end if;
  if new.outcome is null or new.outcome not in ('accepted','came') then
    new.reservation_until:=null;
    return new;
  end if;
  if new.area_id is null then return new; end if;
  if tg_op='UPDATE' and old.area_id=new.area_id and old.outcome in ('accepted','came')
    and (old.party_size,old.requested_date,old.requested_time)=(new.party_size,new.requested_date,new.requested_time)
    then return new; end if;
  select * into a from public.venue_areas where id=new.area_id for update;
  if not found then return null; end if;
  -- Older private notes on areas with no seat count are not reservations.
  if a.state='free' and a.seats is null and new.reservation_until is null and not new.reservation_confirmed
    then return new; end if;
  venues:=array[new.venue_id,a.venue_id] || coalesce(nullif(current_setting('pubmaxx.table_venues',true),'')::text[],'{}');
  arrival:=(new.requested_date+new.requested_time) at time zone 'Europe/London';
  if new.reservation_until is not null and new.reservation_until<=clock_timestamp() then return null; end if;
  if pubmax_private.outing_table_free(a.id,greatest(arrival,clock_timestamp()),
    coalesce(new.reservation_until,pubmax_private.ordinary_table_end(arrival,venues)),venues,null,new.id)<new.party_size
    then return null; end if;
  return new;
end $$;
create trigger check_table_capacity before insert or update on public.table_requests
  for each row execute function pubmax_private.check_table_capacity();

create function pubmax_private.keep_occupied_area() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from pubmax_private.walk_ins where area_id=old.id and closed_at is null and seated_at>now()-interval '2 hours')
    or exists(select from public.table_requests where area_id=old.id and outcome in ('accepted','came')
      and coalesce(reservation_until,pubmax_private.ordinary_table_end((requested_date+requested_time) at time zone 'Europe/London',
        array[venue_id,old.venue_id] || coalesce(nullif(current_setting('pubmaxx.table_venues',true),'')::text[],'{}')))>now())
    or exists(select from pubmax_private.outing_dates d where d.table_area=old.id and (d.info->>'end')::bigint>extract(epoch from now())*1000
      and (d.table_status='accepted' or d.table_status='held' and d.starts_at>now())) then return null; end if;
  return old;
end $$;
create trigger keep_occupied_area before delete on public.venue_areas
  for each row execute function pubmax_private.keep_occupied_area();

create function public.table_service(p_venues text[],p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  venue text:=p_venues[1];
  op text:=p_data->>'type';
  ticket uuid:=(p_data->>'id')::uuid;
  area uuid:=(p_data->>'areaId')::uuid;
  claim uuid;
  audience_key text;
  party pubmax_private.walk_ins;
  req public.table_requests;
  arrival timestamptz;
  departure timestamptz;
begin
  if venue is null then return null; end if;
  if op='read' then
    return jsonb_build_object(
      'open',pubmax_private.table_requests_open(p_venues),
      'revision',coalesce((select revision from pubmax_private.table_service where venue_id=venue),0),
      'parties',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'size',seats,
        'joinedAt',joined_at,'seatedAt',seated_at,'areaId',area_id) order by joined_at,id),'[]')
        from pubmax_private.walk_ins where venue_id=any(p_venues)
          and pubmax_private.active_walk_in(joined_at,seated_at,closed_at)));
  end if;
  if op='delivery' then
    if exists(select from pubmax_private.table_request_attempts where id=ticket and audience is null and expires_at>now())
      then return 'false'; end if;
    -- One snapshot for the opt-in and every recipient, using the current venue before any former id.
    return coalesce((select jsonb_build_object('revision',s.revision,'claims',(
      select coalesce(jsonb_agg(jsonb_build_array(c.account_id,c.id,c.created_at,c.reviewed_at) order by c.account_id),'[]')
      from (
        select * from (
          select distinct on (account_id) account_id,id,created_at,reviewed_at,verification_state
          from public.venue_operators where venue_id=any(p_venues)
          order by account_id,array_position(p_venues,venue_id)
        ) effective where verification_state='verified' order by account_id limit (p_data->>'limit')::integer
      ) c
    )) from pubmax_private.table_service s where s.venue_id=venue and pubmax_private.table_requests_open(p_venues)), 'false'::jsonb);
  end if;
  if op='bind' then
    delete from pubmax_private.table_request_attempts where expires_at<=now();
    -- Existing pre-migration pending sends have no audience proof. Never bind them to a new claim.
    insert into pubmax_private.table_request_attempts(id,audience,expires_at)
      select ticket,p_data->>'audience',
        case when p_data->>'audience' is null
          then ((now() at time zone 'Europe/London')::date+121)::timestamp at time zone 'Europe/London'
          else now()+interval '24 hours' end
      where not exists(select from public.table_requests where id=ticket)
      on conflict do nothing;
    select audience into audience_key from pubmax_private.table_request_attempts where id=ticket;
    if not found then return '"changed"'; end if;
    if audience_key is null then return '"closed"'; end if;
    if audience_key is distinct from p_data->>'audience' then return '"changed"'; end if;
    return '"bound"';
  end if;
  if op='withdraw' then
    -- A concurrent confirmation can hold this row across the deadline.
    select * into req from public.table_requests
      where id=ticket and venue_id=any(p_venues) and requester_user_id=(p_data->>'requester')::uuid
        and delivery='emailed' and (outcome is null or outcome in ('accepted','waitlisted')) for update;
    if not found or ((req.requested_date+req.requested_time) at time zone 'Europe/London')
        + interval '2 hours' <= clock_timestamp() then return 'false'; end if;
    update public.table_requests set outcome='cancelled',outcome_at=now(),area_id=null
      where id=req.id;
    return to_jsonb(found);
  end if;
  claim:=pubmax_private.table_operator(p_venues,p_data->>'operator');
  if claim is null then return 'false'; end if;
  perform set_config('pubmaxx.table_venues',p_venues::text,true);
  if op='remove_area' then
    delete from public.venue_areas where id=area and venue_id=any(p_venues);
    return to_jsonb(found);
  end if;
  if op in ('open','close') then
    if op='open' then
      perform 1 from public.venue_areas where venue_id=any(p_venues) and seats>=6 order by id limit 1 for share;
      if not found then return 'false'; end if;
    end if;
    insert into pubmax_private.table_service (venue_id) values (venue) on conflict do nothing;
    perform 1 from pubmax_private.table_service where venue_id=venue and revision=(p_data->>'revision')::integer for update;
    if not found or pubmax_private.table_requests_open(p_venues)=(op='open') then return 'false'; end if;
    update pubmax_private.table_service set claim_id=case when op='open' then claim end,revision=revision+1
      where venue_id=venue;
    return to_jsonb(found);
  end if;
  if op='confirm' then
    select * into req from public.table_requests where id=ticket and venue_id=any(p_venues) and delivery='emailed'
      and reservation_revision=coalesce((p_data->>'revision')::integer,0)
      and outcome is not distinct from p_data->>'from' and not reservation_confirmed
      and (outcome is null or outcome in ('waitlisted','accepted')) for update;
    if not found then return 'false'; end if;
    arrival:=(req.requested_date+req.requested_time) at time zone 'Europe/London';
    perform 1 from public.venue_areas where id=area and venue_id=any(p_venues) for update;
    if not found then return 'false'; end if;
    departure:=coalesce(req.reservation_until,pubmax_private.ordinary_table_end(arrival,p_venues));
    if departure<=clock_timestamp() or pubmax_private.outing_table_free(area,greatest(arrival,clock_timestamp()),departure,p_venues,null,req.id)<req.party_size
      then return 'false'; end if;
    update public.table_requests set area_id=area,outcome='accepted',outcome_at=clock_timestamp(),
      reservation_confirmed=true,reservation_until=departure where id=ticket and departure>clock_timestamp();
    return to_jsonb(found);
  end if;
  if op='join' then
    perform pg_advisory_xact_lock(hashtextextended(venue,349));
    delete from pubmax_private.walk_ins where venue_id=any(p_venues) and joined_at<now()-interval '1 day';
    select * into party from pubmax_private.walk_ins where id=ticket and venue_id=any(p_venues);
    if found then
      return to_jsonb(party.seats=(p_data->>'size')::integer
        and pubmax_private.active_walk_in(party.joined_at,party.seated_at,party.closed_at));
    end if;
    if (select count(*) from pubmax_private.walk_ins where venue_id=any(p_venues)
      and pubmax_private.active_walk_in(joined_at,seated_at,closed_at))>=100 then return 'false'; end if;
    insert into pubmax_private.walk_ins(id,venue_id,seats) values(ticket,venue,(p_data->>'size')::integer)
      on conflict do nothing;
    return to_jsonb(found);
  end if;
  select * into party from pubmax_private.walk_ins where id=ticket and venue_id=any(p_venues)
    and pubmax_private.active_walk_in(joined_at,seated_at,closed_at) for update;
  if not found then return 'false'; end if;
  if op='leave' and party.area_id is not distinct from area then
    update pubmax_private.walk_ins set closed_at=now() where id=ticket;
    return 'true';
  end if;
  if op='seat' and party.area_id is null then
    perform 1 from public.venue_areas where id=area and venue_id=any(p_venues) for update;
    arrival:=clock_timestamp();
    if not found or party.joined_at<=arrival-interval '4 hours'
      or pubmax_private.outing_table_free(area,arrival,arrival+interval '2 hours',p_venues,null)<party.seats then return 'false'; end if;
    update pubmax_private.walk_ins set area_id=area,seated_at=arrival where id=ticket;
    return 'true';
  end if;
  return 'false';
end $$;

revoke all on function pubmax_private.check_table_capacity(),pubmax_private.keep_occupied_area(),public.table_service(text[],jsonb)
  from public,anon,authenticated;
grant execute on function public.table_service(text[],jsonb) to service_role;
do $$ begin
  if exists (select from pg_roles where rolname='posthog_reader') then
    revoke all on pubmax_private.table_service, pubmax_private.walk_ins, pubmax_private.table_request_attempts from posthog_reader;
    revoke all on function public.table_service(text[],jsonb),public.answer_table_request(uuid,text[],text,text,integer,text),
      public.hold_table_request(uuid,text[],uuid,uuid,integer,text) from posthog_reader;
  end if;
end $$;
commit;
