-- Rollback of 0322. Restores the 0022 feed index and drops the 0322 one.
--
-- Costs only the speed of the public feed read: it goes back to scanning the
-- whole pint_drops table and sorting it. No row and no answer changes.
begin;

create index if not exists visit_reports_visible_created_idx
  on public.pint_drops (created_at desc)
  where status = 'visible' and (visibility is distinct from 'legacy');

drop index if exists public.pint_drops_public_feed_created_idx;

commit;
