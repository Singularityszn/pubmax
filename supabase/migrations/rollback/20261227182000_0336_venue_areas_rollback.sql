-- This loses every area a pub named and the state of each. Deploy the previous
-- app first.
-- Roll back 0339 (table request holds) first if it is applied: its area_id
-- column points at this table, and this drop fails while it does.
begin;
drop function if exists public.set_venue_area_state(uuid, text[], text, integer, text);
drop function if exists public.add_venue_area(text, text[], text, integer);
drop table if exists public.venue_areas;
commit;
