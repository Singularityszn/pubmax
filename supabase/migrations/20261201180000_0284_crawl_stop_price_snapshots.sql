begin;

alter table public.crawl_story_stops add column price_snapshot jsonb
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

create function public.save_crawl_story_with_prices(p_story jsonb, p_stops jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_slug text;
begin
  v_slug := public.save_crawl_story(p_story, p_stops);
  update public.crawl_story_stops saved
     set price_snapshot = stop->'price_snapshot'
    from jsonb_array_elements(p_stops) stop
   where saved.id = (stop->>'id')::uuid
     and saved.crawl_story_id = (p_story->>'id')::uuid
     and saved.price_snapshot is null
     and stop->'price_snapshot' <> 'null'::jsonb;
  return v_slug;
end $$;

revoke all on function public.save_crawl_story_with_prices(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_crawl_story_with_prices(jsonb, jsonb) to service_role;

commit;
