-- 0322: the public Pint Drop feed reads its newest rows from an index.
--
-- The public feed read (lib/pintDropsStore.ts, listVisibleHistory) reaches
-- PostgREST as
--
--   select * from public.pint_drops
--    where status = 'visible' and visibility <> 'legacy'
--    order by created_at desc limit 500
--
-- 0022 built visit_reports_visible_created_idx for this read, with the
-- predicate `visibility is distinct from 'legacy'`. The planner uses a partial
-- index only when it can prove the predicate from the query, and it cannot
-- prove `is distinct from` from `<>`. So the read never used that index. It
-- scanned the whole table and sorted it. visibility is NOT NULL (0012), so
-- `<>` and `is distinct from` keep the same rows.
--
-- No read uses the 0022 index. No app query and no SQL function sends
-- `is distinct from 'legacy'`, so this migration drops it.
--
-- Plain `create index if not exists` inside the transaction, the 0297 pattern:
-- `concurrently` cannot run in a transaction block, and pint_drops is small
-- enough that the brief build lock is the cheaper risk than a half-applied
-- file. This is a speed migration and nothing depends on it: the code answers
-- the same rows with or without it.

begin;

create index if not exists pint_drops_public_feed_created_idx
  on public.pint_drops (created_at desc)
  where status = 'visible' and visibility <> 'legacy';

drop index if exists public.visit_reports_visible_created_idx;

commit;
