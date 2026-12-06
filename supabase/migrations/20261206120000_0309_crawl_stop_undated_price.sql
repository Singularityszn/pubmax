-- A crawl stop price snapshot keeps an undated sourced price. observedOn may be
-- absent or JSON null. A present string date keeps its YYYY-MM-DD form.
begin;

alter table public.crawl_story_stops
  drop constraint crawl_story_stops_price_snapshot_check;

alter table public.crawl_story_stops
  add constraint crawl_story_stops_price_snapshot_check
  check (price_snapshot is null or (
    jsonb_typeof(price_snapshot) = 'object'
    and price_snapshot ?& array['priceGbp', 'source', 'measure']
    and jsonb_typeof(price_snapshot->'priceGbp') = 'number'
    and (price_snapshot->>'priceGbp')::numeric > 0
    and jsonb_typeof(price_snapshot->'source') = 'string'
    and length(btrim(price_snapshot->>'source')) > 0
    and (
      coalesce(jsonb_typeof(price_snapshot->'observedOn'), 'null') = 'null'
      or (
        jsonb_typeof(price_snapshot->'observedOn') = 'string'
        and price_snapshot->>'observedOn' ~ '^\d{4}-\d{2}-\d{2}$'
      )
    )
    and jsonb_typeof(price_snapshot->'measure') = 'string'
    and price_snapshot->>'measure' = 'pint'
  ));

commit;
