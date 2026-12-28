-- No contact details or email delivery. This request belongs to exactly one private occurrence.
begin;
alter table pubmax_private.outing_dates
  add column table_id uuid unique,
  add column table_revision integer not null default 0 check (table_revision >= 0),
  add column table_status text check (table_status in ('sent','held','accepted','declined','cancelled')),
  add column table_size integer check (table_size between 6 and 20),
  add column table_area uuid,
  add check ((table_status is null) = (table_id is null)),
  add check ((table_status is null) = (table_size is null)),
  add check ((table_area is not null) = coalesce(table_status in ('held','accepted'),false));
create index outing_table_venue on pubmax_private.outing_dates ((info #>> '{fields,tableVenue}'), starts_at)
  where table_status in ('sent','held','accepted');
create index outing_table_area on pubmax_private.outing_dates (table_area,starts_at) where table_area is not null;

-- The outing store already locks the occurrence and advances revision on every commit.
create function pubmax_private.reset_outing_table() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.info #>> '{fields,table}' = 'true' and (
    old.starts_at is distinct from new.starts_at or old.info->>'end' is distinct from new.info->>'end'
    or old.info #>> '{date,meetingPoint}' is distinct from new.info #>> '{date,meetingPoint}'
    or old.info #>> '{fields,tableVenue}' is distinct from new.info #>> '{fields,tableVenue}'
    or new.info #>> '{date,cancelled}' = 'true' and old.info #>> '{date,cancelled}' = 'false') then
    new.table_status := null;
    new.table_area := null;
    new.table_size := null;
    new.table_id := null;
    new.table_revision := old.table_revision + 1;
  end if;
  return new;
end $$;
create trigger reset_outing_table before update of info on pubmax_private.outing_dates
  for each row execute function pubmax_private.reset_outing_table();

-- Match tableHolds.ts for existing emailed requests. An outing instead reserves its advertised time window.
create function pubmax_private.ordinary_table_end(p_from timestamptz,p_venues text[])
returns timestamptz language sql stable set search_path = '' as $$
  select p_from + case when exists (
    select from public.operator_proposals p
    cross join lateral (select ((p.payload->>'onDate')::date +
      substring(p.payload->>'startsAt' from '([0-2][0-9]:[0-5][0-9]) London time$')::time)
      at time zone 'Europe/London' as kickoff) k
    where p.venue_id=any(p_venues) and p.status='accepted' and p.type='event'
      and p.payload->>'screening'<>'' and p.payload->>'title'<>''
      and k.kickoff < p_from + interval '2 hours' and k.kickoff > p_from - interval '2 hours'
  ) then interval '3 hours' else interval '2 hours' end
$$;

-- The busiest instant in [start,finish) decides whether a group fits. Departures make room at once.
create function pubmax_private.outing_table_free(p_area uuid,p_start timestamptz,p_end timestamptz,
  p_venues text[],p_except uuid,p_ordinary uuid default null)
returns integer language sql stable set search_path = '' as $$
  with stays as (
    select d.starts_at as arrival,to_timestamp((d.info->>'end')::double precision/1000) as departure,d.table_size as seats
      from pubmax_private.outing_dates d where d.table_area=p_area and d.table_id is distinct from p_except
        and d.starts_at < p_end and (d.table_status='accepted' or d.table_status='held' and d.starts_at>now())
    union all
    select t.arrival,pubmax_private.ordinary_table_end(t.arrival,p_venues),r.party_size
      from public.table_requests r
      cross join lateral (select (r.requested_date+r.requested_time) at time zone 'Europe/London' as arrival) t
      where r.area_id=p_area and r.id is distinct from p_ordinary and r.outcome in ('accepted','came')
        and t.arrival < p_end and t.arrival > p_start - interval '3 hours'
  ), remaining as (
    select greatest(arrival,p_start,now()) as arrival,departure,seats from stays where departure>greatest(p_start,now())
  ), changes as (
    select arrival as at_time,seats from remaining
    union all select departure,-seats from remaining
  ), occupancy as (select sum(seats) over (order by at_time) as occupied from changes)
  select coalesce((select greatest(0,a.seats-coalesce((select max(occupied) from occupancy),0))::integer
    from public.venue_areas a where a.id=p_area and a.venue_id=any(p_venues) and a.state='free' and a.seats is not null),0)
$$;

-- Both allocation paths lock the same area before reading other groups. Preserve ordinary holds outside the pilot.
create function pubmax_private.protect_outing_table() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  arrival timestamptz;
  departure timestamptz;
  venues text[];
begin
  if new.area_id is null or new.outcome is null or new.outcome not in ('accepted','came') then return new; end if;
  if tg_op='UPDATE' and old.area_id=new.area_id and old.outcome in ('accepted','came')
    and (old.party_size,old.requested_date,old.requested_time)=(new.party_size,new.requested_date,new.requested_time)
    then return new; end if;
  select array[new.venue_id,a.venue_id] into venues from public.venue_areas a where a.id=new.area_id for update;
  if not exists(select from pubmax_private.outing_dates where table_area=new.area_id) then return new; end if;
  arrival := (new.requested_date+new.requested_time) at time zone 'Europe/London';
  departure := pubmax_private.ordinary_table_end(arrival,venues);
  if exists(select from pubmax_private.outing_dates d where d.table_area=new.area_id and d.starts_at<departure
    and to_timestamp((d.info->>'end')::double precision/1000)>arrival
    and (d.table_status='accepted' or d.table_status='held' and d.starts_at>now()))
    and pubmax_private.outing_table_free(new.area_id,arrival,departure,venues,null,new.id)<new.party_size then
    return null;
  end if;
  return new;
end $$;
create trigger protect_outing_table before insert or update on public.table_requests
  for each row execute function pubmax_private.protect_outing_table();

create function public.outing_table(p_op text,p_user uuid,p_venues text[],p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d pubmax_private.outing_dates%rowtype;
  owner_id uuid;
  area uuid;
  size integer;
  occupied integer;
  finish timestamptz;
  outcome text;
  expected integer := (p_data->>'revision')::integer;
  staff boolean := p_op in ('list','hold','accepted','declined','cancelled');
  verified boolean;
  claim text;
  venue text := p_venues[1];
begin
  if venue is null then return null; end if;
  if p_op='available' then
    return to_jsonb(exists (select from (
      select distinct on (o.account_id) o.verification_state from public.venue_operators o
        where o.venue_id=any(p_venues) and o.account_id is distinct from p_user::text
        order by o.account_id,array_position(p_venues,o.venue_id)
    ) claims where claims.verification_state='verified'));
  end if;
  if p_user is null then return null; end if;
  if staff then
    select o.verification_state into claim from public.venue_operators o
      where o.account_id=p_user::text and o.venue_id=any(p_venues)
      order by array_position(p_venues,o.venue_id) limit 1 for share;
    if claim is distinct from 'verified' then return case when p_op='list' then null else 'false'::jsonb end; end if;
  end if;
  if p_op='list' then
    return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',x.table_id,'status',x.table_status,'revision',x.table_revision,'size',x.table_size,
      'capacity',(x.info #>> '{fields,capacity}')::int,'area',x.table_area,
      'from',extract(epoch from x.starts_at)*1000,'until',(x.info->>'end')::bigint,
      'areas',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,
        'free',pubmax_private.outing_table_free(a.id,x.starts_at,to_timestamp((x.info->>'end')::double precision/1000),
          p_venues,x.table_id)) order by a.name),'[]') from public.venue_areas a where a.venue_id=any(p_venues))
      ) order by x.starts_at),'[]')
      from pubmax_private.outing_dates x join pubmax_private.outing_clubs c on c.id=x.club_id
      where x.info #>> '{fields,tableVenue}'=venue and x.table_status in ('sent','held','accepted')
        and c.owner_id<>p_user and x.info #>> '{date,cancelled}'='false'
        and case when x.table_status='accepted' then (x.info->>'end')::bigint>extract(epoch from now())*1000
          else x.starts_at>now() end);
  end if;

  if staff then
    select * into d from pubmax_private.outing_dates where table_id=(p_data->>'id')::uuid for update;
  else
    select * into d from pubmax_private.outing_dates where id=p_data->>'id' for update;
  end if;
  if d.id is null or d.info #>> '{fields,table}' is distinct from 'true'
    or d.info #>> '{fields,tableVenue}' is distinct from venue or d.info #>> '{date,cancelled}' is distinct from 'false'
    then return 'false'; end if;
  select c.owner_id into owner_id from pubmax_private.outing_clubs c where c.id=d.club_id;
  if (staff and owner_id=p_user) or (not staff and p_op<>'read' and owner_id<>p_user) then return 'false'; end if;
  finish := to_timestamp((d.info->>'end')::double precision/1000);
  outcome := d.table_status;
  if outcome in ('sent','held') and d.starts_at<=now() or outcome='accepted' and finish<=now() then outcome := 'expired'; end if;
  verified := (public.outing_table('available',owner_id,p_venues,'{}'))::boolean
    and exists (select from pubmax_private.outing_guests g where g.outing_id=d.id and g.user_id=owner_id
      and g.member_id::text=d.info->>'owner' and g.payload #>> '{party,status}'='confirmed');
  if p_op='read' then
    if d.revision is distinct from (p_data->>'version')::bigint then return null; end if;
    return jsonb_build_object('id',d.table_id,'revision',d.table_revision,'status',coalesce(outcome,'unrequested'),
      'area',d.table_area,'areaName',(select name from public.venue_areas where id=d.table_area and venue_id=any(p_venues)),
      'size',coalesce(d.table_size,(d.info #>> '{fields,capacity}')::int),'verified',verified,
      'secured',coalesce(verified and outcome='accepted'
        and pubmax_private.outing_table_free(d.table_area,d.starts_at,finish,p_venues,d.table_id)>=d.table_size,false));
  end if;
  if p_op='request' and verified and d.table_revision=expected+1 and outcome='sent' then return 'true'; end if;
  if d.table_revision is distinct from expected or finish<=now() then return 'false'; end if;
  if p_op in ('cancelled','withdraw') then
    if outcome is null or outcome not in ('sent','held','accepted') then return 'false'; end if;
    outcome := 'cancelled';
  -- A confirmed group may move until departure. A provisional hold still expires at arrival.
  elsif not verified or (d.starts_at<=now() and not (p_op='hold' and outcome='accepted')) then return 'false';
  elsif p_op='request' then
    if outcome in ('sent','held','accepted') then return 'false'; end if;
    outcome := 'sent';
    d.table_id := gen_random_uuid();
    d.table_size := (d.info #>> '{fields,capacity}')::int;
  elsif p_op='declined' and outcome in ('sent','held') then
    outcome := 'declined';
  elsif (p_op='hold' and outcome in ('sent','held','accepted')) or (p_op='accepted' and outcome='held') then
    area := case when p_op='hold' then (p_data->>'areaId')::uuid else d.table_area end;
    size := case when p_op='hold' then (p_data->>'partySize')::integer else d.table_size end;
    if area is null or size is null or size not between 6 and (d.info #>> '{fields,capacity}')::int
      or (p_op='hold' and area=d.table_area and size=d.table_size) then return 'false'; end if;
    perform 1 from public.venue_areas a where a.id=area and a.venue_id=any(p_venues) for update;
    if not found or pubmax_private.outing_table_free(area,d.starts_at,finish,p_venues,d.table_id)<size then return 'false'; end if;
    select coalesce(sum((payload #>> '{party,size}')::int),0) into occupied from pubmax_private.outing_guests
      where outing_id=d.id and payload #>> '{party,status}' in ('confirmed','offered');
    if occupied+coalesce((d.info->>'occupied')::int,0)>size then return 'false'; end if;
    outcome := case when p_op='accepted' or outcome='accepted' then 'accepted' else 'held' end;
    d.table_size := size;
  else return 'false';
  end if;
  update pubmax_private.outing_dates set table_id=d.table_id,table_revision=table_revision+1,revision=revision+1,
    table_status=outcome,table_area=area,table_size=d.table_size where id=d.id;
  return 'true';
end $$;
revoke all on function pubmax_private.reset_outing_table(),pubmax_private.protect_outing_table(),
  pubmax_private.ordinary_table_end(timestamptz,text[]),
  pubmax_private.outing_table_free(uuid,timestamptz,timestamptz,text[],uuid,uuid),
  public.outing_table(text,uuid,text[],jsonb) from public,anon,authenticated;
grant execute on function public.outing_table(text,uuid,text[],jsonb) to service_role;
do $$ begin
  if exists (select from pg_roles where rolname='posthog_reader') then
    execute 'revoke all on function public.outing_table(text,uuid,text[],jsonb) from posthog_reader';
  end if;
end $$;
commit;
