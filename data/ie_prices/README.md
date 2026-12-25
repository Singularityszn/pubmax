# Ireland price staging

Ireland prices are stored separately from the UK price bundle.

- Seed packs: `data/osm/ie/ie_osm_pubs.json` and `data/osm/ie/ie_osm_bars.json`.
- Crawl commands: `npm run harvest:ie-prices-contextdev -- --kind pub-site` and
  `npm run harvest:uk-prices-contextdev -- --country ie --kind pub-site`.
- Ledger, Markdown captures, staged rows and the run report live in ignored
  `data-harvest/contextdev-price-ie/`.
- Daily batch files live in `data/ie_prices/batches/YYYY-MM-DD.jsonl`. Each row
  carries a `venue-ie-*` id, `country: "IE"`, `currency: "EUR"` and `priceEur`.
- Batch cleaning drops boilerplate, food, add-on and ambiguous labels. It
  repairs a category when the printed drink name clearly names another
  category, such as Bushmills or Jameson filed as beer.

The shared price reader is built around the pound sign. For Irish pages the
Context.dev batch maps `€` to that symbol before applying the same rules, with
no numeric conversion, and records the row currency as EUR.

Merging these rows into the app requires a currency model and Ireland venue
identity support first.
