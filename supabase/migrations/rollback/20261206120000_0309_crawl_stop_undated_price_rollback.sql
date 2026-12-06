-- Rollback for 0309 (undated crawl stop price snapshots).
--
-- COST: a saved crawl stop whose snapshot has no observedOn loses its price
-- snapshot, so that stop shows no price on its crawl story. Dated snapshots
-- stay. It discloses nothing. Safe to re-run.
begin;

update public.crawl_story_stops
   set price_snapshot = null
 where price_snapshot is not null
   and coalesce(jsonb_typeof(price_snapshot->'observedOn'), 'null') = 'null';

alter table public.crawl_story_stops
  drop constraint if exists crawl_story_stops_price_snapshot_check;

alter table public.crawl_story_stops
  add constraint crawl_story_stops_price_snapshot_check
  check (price_snapshot is null or (
    jsonb_typeof(price_snapshot) = 'object'
    and price_snapshot ?& array['priceGbp', 'source', 'observedOn', 'measure']
    and jsonb_typeof(price_snapshot->'priceGbp') = 'number'
    and (price_snapshot->>'priceGbp')::numeric > 0
    and jsonb_typeof(price_snapshot->'source') = 'string'
    and length(btrim(price_snapshot->>'source')) > 0
    and jsonb_typeof(price_snapshot->'observedOn') = 'string'
    and price_snapshot->>'observedOn' ~ '^\d{4}-\d{2}-\d{2}$'
    and jsonb_typeof(price_snapshot->'measure') = 'string'
    and price_snapshot->>'measure' = 'pint'
  ));

commit;
