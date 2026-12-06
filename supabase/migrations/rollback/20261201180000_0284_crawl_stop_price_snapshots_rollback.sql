-- Reverts crawl stops to their earlier shape and discards price snapshots.
begin;
drop function public.save_crawl_story_with_prices(jsonb, jsonb);
alter table public.crawl_story_stops drop column price_snapshot;
commit;
