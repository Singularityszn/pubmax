-- Rollback of 0297. Drops the two rating handle indexes.
--
-- Costs only the speed of the points read: counting one person's drink and pub
-- ratings goes back to walking the primary key or scanning the table. No row
-- and no answer changes.
begin;

drop index if exists public.drink_ratings_handle_id_idx;
drop index if exists public.venue_ratings_handle_id_idx;

commit;
