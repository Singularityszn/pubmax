-- Stops requests and loses retry receipts, opt-ins, guest confirmations and anonymous walk-ins. Cancelled requests stay declined.
begin;
drop function public.table_service(text[],jsonb);
drop function pubmax_private.table_requests_open(text[]);
drop table pubmax_private.table_request_attempts;
drop trigger end_table_opt_in on public.venue_operators;
drop function pubmax_private.end_table_opt_in();
drop function pubmax_private.active_walk_in(timestamptz,timestamptz,timestamptz);
drop trigger check_table_capacity on public.table_requests;
drop trigger keep_occupied_area on public.venue_areas;
drop function pubmax_private.check_table_capacity();
drop function pubmax_private.keep_occupied_area();
create or replace function pubmax_private.outing_table_free(p_area uuid,p_start timestamptz,p_end timestamptz,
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

drop function public.hold_table_request(uuid,text[],uuid,uuid,integer,text);
drop function public.answer_table_request(uuid,text[],text,text,integer,text);
drop function pubmax_private.table_operator(text[],text);
create function public.hold_table_request(
  p_id uuid, p_venue_ids text[], p_from uuid, p_area_id uuid
) returns setof public.table_requests
language sql security definer set search_path = '' as $$
  update public.table_requests r
  set area_id = p_area_id
  where r.id = p_id and r.venue_id = any (p_venue_ids) and r.delivery = 'emailed'
    and r.outcome in ('accepted', 'came')
    and r.area_id is not distinct from p_from
    and p_area_id is distinct from p_from
    and (p_area_id is null or exists (
      select 1 from public.venue_areas a where a.id = p_area_id and a.venue_id = any (p_venue_ids)))
  returning r.*;
$$;

create function public.answer_table_request(
  p_id uuid, p_venue_ids text[], p_from text, p_to text
) returns setof public.table_requests
language sql security definer set search_path = '' as $$
  update public.table_requests
  set outcome = p_to, outcome_at = now()
  where id = p_id and venue_id = any (p_venue_ids) and delivery = 'emailed'
    and outcome is not distinct from p_from
    and (p_to in ('accepted', 'declined')
      or (p_to in ('came', 'missed') and outcome is distinct from 'declined'
        and requested_date <= (now() at time zone 'Europe/London')::date))
  returning *;
$$;

revoke all on function public.answer_table_request(uuid,text[],text,text),
  public.hold_table_request(uuid,text[],uuid,uuid) from public,anon,authenticated;
grant execute on function public.answer_table_request(uuid,text[],text,text),
  public.hold_table_request(uuid,text[],uuid,uuid) to service_role;
do $$ begin
  if exists (select from pg_roles where rolname='posthog_reader') then
    revoke all on function public.answer_table_request(uuid,text[],text,text),
      public.hold_table_request(uuid,text[],uuid,uuid) from posthog_reader;
  end if;
end $$;

update public.table_requests set outcome='declined' where outcome='cancelled';
update public.table_requests set outcome=null,outcome_at=null where outcome='waitlisted';
alter table public.table_requests drop column reservation_confirmed, drop column reservation_until, drop column reservation_revision, drop constraint table_requests_outcome_check,
  add constraint table_requests_outcome_check check (outcome in ('accepted','declined','came','missed'));
drop table pubmax_private.walk_ins, pubmax_private.table_service;
commit;
