# Ireland price staging

Ireland prices are stored separately from the UK price bundle.

- Seed packs: `data/osm/ie/ie_osm_pubs.json` and `data/osm/ie/ie_osm_bars.json`.
- Crawl commands: `npm run harvest:ie-prices-contextdev -- --kind pub-site` and
  `npm run harvest:uk-prices-contextdev -- --country ie --kind pub-site`.
- Ledger, Markdown captures, staged rows and the run report live in ignored
  `data-harvest/contextdev-price-ie/`.
- Daily batch files live in `data/ie_prices/batches/YYYY-MM-DD.jsonl`. Each row
  carries a `venue-ie-*` id, `country: "IE"`, `currency: "EUR"` and `priceEur`.
- `npm run build:ie-price-bundle` turns those batches into
  `public/data/ie_prices/rows.json`, which the server and base-map builder read.
- `2026-12-25-friend.jsonl` holds the friend-supplied Ireland prices. Each row
  keeps its `sourceType`, `confidence`, `sourceUrl` and `observedAt`. The 467
  extra GetPint venues without an OSM id live in `friend-pubs.json` and use
  stable `gp-` references on the base map.
- Batch cleaning drops boilerplate, food, add-on and ambiguous labels. It
  repairs a category when the printed drink name clearly names another
  category, such as Bushmills or Jameson filed as beer.

The shared price reader is built around the pound sign. For Irish pages the
Context.dev batch maps `€` to that symbol before applying the same rules, with
no numeric conversion, and records the row currency as EUR.

The base map carries `venue-ie-*` rows with EUR listed prices, and the base pub
sheet shows the listed price and drink menu in euros. Curated Ireland venues and
EUR community price submission are not part of this step.
