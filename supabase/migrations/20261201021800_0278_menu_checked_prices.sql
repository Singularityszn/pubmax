alter table public.pint_drops add column if not exists menu_prices jsonb;

alter table public.pint_drops
  drop constraint if exists pint_drops_menu_prices_check,
  add constraint pint_drops_menu_prices_check check (
    menu_prices is null or (
      jsonb_typeof(menu_prices) = 'array'
      and jsonb_array_length(menu_prices) between 1 and 20
      and venue_photo_key is not null
      and price_gbp is null
      and price_evidence is null
    )
  );
