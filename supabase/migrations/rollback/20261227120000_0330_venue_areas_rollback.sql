-- This loses every area a pub named and the state of each. Deploy the previous
-- app first.
begin;
drop function if exists public.set_venue_area_state(uuid, text[], text, integer, text);
drop function if exists public.add_venue_area(text, text[], text, integer);
drop table if exists public.venue_areas;
commit;
