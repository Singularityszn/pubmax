-- Rollback for 0307 (the dated price snapshot archive).
--
-- COST: every archived snapshot row is deleted. The app never reads these
-- tables, so no pin, menu or price moves. The rows can be loaded again from
-- the retained files with scripts/import_price_snapshots.mjs after 0307 is applied
-- again. It discloses nothing. Safe to re-run.
begin;

drop table if exists public.price_snapshot_rows;
drop table if exists public.price_snapshots;

commit;
