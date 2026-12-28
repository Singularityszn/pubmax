-- The area a pub keeps for a table request it said yes to.
-- Apply only on the captain's instruction, after 0336.
--
-- This is the pub's own note of its floor. It takes no booking, no deposit and
-- no card, and it sends the guest nothing. A hold has no end stored here: the
-- app works out the end from the request's own day and time when it reads.
begin;

alter table public.table_requests
  add column area_id uuid references public.venue_areas (id) on delete set null;
create index table_requests_area_idx on public.table_requests (area_id) where area_id is not null;

-- The only writer of a hold. It lands only on a request this pub has said yes
-- to and has not marked as a no-show, from the area the tapper saw, and only on
-- one of this pub's own areas.
-- Null lets the area go. No row back means the tap changed nothing.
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
revoke all on function public.hold_table_request(uuid, text[], uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.hold_table_request(uuid, text[], uuid, uuid) to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    execute 'revoke all on function public.hold_table_request(uuid, text[], uuid, uuid) from posthog_reader';
  end if;
end $$;

commit;
