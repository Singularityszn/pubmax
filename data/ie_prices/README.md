# Ireland price staging

Ireland prices are stored separately from the UK price bundle.

The `superseded/` directory holds earlier menu readings outside the active
batches. Some earlier descriptions or measures needed correction. The builder
reads only `batches/`. The venue can link an older score when its menu identifies
the same product. Scores remain separate and only the current item has a price.

- Seed packs: `data/osm/ie/ie_osm_pubs.json` and `data/osm/ie/ie_osm_bars.json`.
- Crawl commands: `npm run harvest:ie-prices-contextdev -- --kind pub-site` and
  `npm run harvest:uk-prices-contextdev -- --country ie --kind pub-site`.
- Ledger, Markdown captures, staged rows and the run report live in ignored
  `data-harvest/contextdev-price-ie/`.
- Daily batch files live in `data/ie_prices/batches/YYYY-MM-DD.jsonl`. Each row
  carries a `venue-ie-*` id, `country: "IE"`, `currency: "EUR"` and `priceEur`.
- `npm run build:ie-price-bundle` turns those batches into
  `public/data/ie_prices/rows.json`, which the server and base-map builder read.
- `2026-12-25-friend.jsonl` holds the approved friend-supplied rows: public
  official pub websites and PDF menus only. Each row keeps `sourceType`
  (`official_menu` or `pdf_menu`), `confidence`, `sourceUrl` and `observedAt`.
- `2026-12-25-getpint.jsonl` holds the friend-supplied GetPint reports that
  the captain approved on 2026-12-25, and the Exa reads that came from a pub's
  own site or PDF menu. A GetPint row is kept only when:
  - GetPint's own coordinates put the pub at the mapped pub of the same name.
  - The report is dated 2025 or later. 2024-01-01 is GetPint's placeholder day.
  - It names a drink that is poured as a pint. GetPint tracks pints only.
  - The pub's own menu gives no pint price. The menu wins.
  - The figure is plausible for that pub and place.
- GetPint pubs with no mapped pub, and its Northern Ireland pubs, stay out.
  Other Exa reads stay out: they file one pub's price under another.
- `2026-12-31-irish-pint-listings.jsonl` holds reports from The Guinndex
  and PubHub. Each page gives a price in euros for one pint of Guinness.
  The pub name and Eircode or street address must match the place on the map.
  The app treats each row as a directory report. The `observedAt` field
  records the price date. The `readAt` field records when we read the page.
  A check of the venue details alone cannot establish the price date.
- Batch cleaning drops boilerplate, food, add-on and ambiguous labels. It
  repairs a category when the printed drink name clearly names another
  category, such as Bushmills or Jameson filed as beer.

The shared price reader is built around the pound sign. For Irish pages the
Context.dev batch maps `€` to that symbol before applying the same rules, with
no numeric conversion, and records the row currency as EUR.

The base map carries `venue-ie-*` rows with EUR listed prices. The base pub
sheet and the community price contribution form format and accept prices in
euros for these venues.
