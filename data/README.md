# Pint Prices Extract

Source: https://www.pint-prices.com/

First full extract: `2026-07-03T23:10:47+00:00`

The current collection stamp lives in `data/freshness_registry.json`
(the `pint_prices` entry), anchored at noon UTC on the collection's UTC day.
`lib/dataFreshness.ts` derives `PINT_DATASET_OBSERVED_AT` from this stamp at build time.
The export pipeline writes it via `scripts/export_app_dataset_json.py --collected-at <ISO>`.

That stamp dates dataset collection, not an individual price. Each row keeps
its source-read instant in `scraped_at_values`. `legacyPintPriceObservedAt` in
`lib/drinks.ts` reads that row's date, which determines its price standing.
The [fact evidence contract](../docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings)
governs borough fact and FAQ evidence. A re-collection dates only the rows
whose prices the source still states. An unread row keeps its previous read
date. A row without a read date, such as an outer-London gazetteer seed,
claims no listing. Never apply a shared collection stamp to an unread row.
The [price copy rule](../docs/VOICE.md#the-mission-said-plainly) owns how prices
appear in the interface.

Tests that need fresh bundled prices use `PINT_DATASET_TEST_NOW` from
`__tests__/helpers/pintDatasetClock.ts`. This clock follows both the registry stamp and the latest row read.

## Re-collecting the prices

`node scripts/refresh_pint_price_observations.mjs` reads the borough and pub pages
listed in the source's sitemap. It refuses before any network request
until `lib/harvest/sourceRegistry.ts` holds an allowed `pint-prices-com` row with a
`nonFirstPartyException`, because pint-prices.com is an aggregator rather than a
pub's own site. That row is the captain's call. With the row in place, every
page is asked of robots.txt live and must stay on the row's own host. For every row the source still
states, it writes the figure the source states and stamps the row's
`scraped_at_values` with the run's instant, whether or not the figure moved. It
never removes a row, so the layered artifact below keeps every row it holds.
It does not edit `pint_prices_app_dataset.csv`. It records each read in
`pint_price_rereads.jsonl` and runs `scripts/build_app_dataset.py`, which builds
the CSV from the extracts and that file. The bundled JSON is written last, so a
failed build changes nothing.

Each line of `pint_price_rereads.jsonl` names one listing, drink and extract
price, the instant it was read, and the source's `price` if that has moved. When
you edit an extract:

- **A price, drink or listing changes, or a row goes.** The build stops and names
  the line that no longer matches. Delete that line and build again. A changed row
  then takes the extract's own price and date until the next refresh.
- **A row is read again at the same price.** The newer day wins. An older re-read
  never replaces it, so no line needs a change.
- **A row is added.** The re-reads need no change. The new row keeps the extract's
  own date until the next refresh.
- **Either way, later `app_price_id` values can shift.** The re-reads do not use
  them, but the postcode correction, quarantine and exception registries do. If the
  build stops on one, find the row by its name and postcode and update its
  `appPriceId` in that registry.

Each row and CSV record is read against the listing page in its own `pub_url`
(or `constructed_pub_url`), never by its display name or the bundle's
`app_price_id`. The venue canonicalizer rewrites a merged row's name and address
to another listing's, and a later build reassigned the CSV's ids.

`--capture <dir>` replays saved pages without network requests or a source-policy check.
It dates re-observed and attached rows by the capture's last logged request.
The [`readCapture` comment](../scripts/refresh_pint_price_observations.mjs) defines the capture file format.

`--attach-matched-listings` adds a priced row for a pint no held row states,
only where the canonicalizer's same-pub rule puts its listing on exactly one
venue the dataset already holds. It never adds a venue.
Listings need coordinates within the London boundary, and a venue that already prices the pint keeps its row.
New rows enter only the bundled JSON, not the CSV.
With `--unmatched-report <path>`, the command writes rejected pints and their reasons to that file.
`--report-only` leaves the datasets unchanged but still writes a requested unmatched report.
The coverage check counts only held priced rows with a Pint Prices listing URL.
The script defines minimum observation and coverage limits.
Then stamp the registry with the collection instant reported by the command:

    python3 scripts/export_app_dataset_json.py --collected-at <ISO> --stamp-only

The registry's `refreshWorkflow` names the remaining publication steps.
`npm run export:data` re-exports this same CSV and collects no prices.
It is not a safe way to regenerate the bundle on its own,
because `public/data/pint_prices_app_dataset.json` is LAYERED - the outer-London
OSM merge, the Wikipedia London list and the two gazetteer seeds add rows the CSV
does not carry. Optional matched price rows are also absent from the CSV.
The export refuses a row loss unless `--allow-row-loss` says it is intended.
The amenity cells stamped from each pub's own website are layered too:
the CSV does not carry them and the row-loss guard cannot see them, so after a
re-export run `npm run harvest:pub-website-amenities -- --restamp`. It stamps
`data/amenities/london_pub_website_evidence.json` back onto the dataset with no
fetch and no model call; the script header owns the details. Pages and quotes
proven chain-wide stay in `data/amenities/london_pub_website_chain_pages.json`,
with every pub that has read each page or stated each quote, so a later
harvest skips those pages, no stamp uses them and a page or quote seen by pubs
on different runs is still proven.

The website evidence file retains raw quotes. To derive the accepted quotes,
parse its rows and the chain file, then pass them to `pubSpecificEvidence` with
`parseChainDenylist` from `lib/harvest/pubWebsiteAmenities.ts`. The function
removes chain-wide pages and quotes and quotes that do not state an amenity.
The runtime reader also validates each row and its observation date before use.

The Place Details Pro receipt in `places_verification/london.json` groups calls
by their recorded request mask in `callsByFieldMask`. `configuredFieldMask` holds
the current request mask. Historical `businessStatus` calls remain separate
from `businessStatus,displayName` calls. The producer keeps each pub request's
mask in its checkpoint. A retained call without a recorded mask has a null mask
in the receipt. The historical call count and cost do not change.

`places_identity_rejections.json` records proven mismatches without changing
the historical Places receipt. The enrichment builder excludes those pairs.
It also withholds any Places ID still shared by distinct OSM identities.

Closure evidence expires 365 days after its observation. Re-verify each closure
before then to keep hiding it. The verification job preserves each observation's
own date when it carries older closures into a new receipt.

The browser downloads `confirmed_pub_closures.json`, so it holds only what a page or
builder reads and the source link. Record each source's name in
`confirmed_pub_closure_source_names.json`, under the same venue id.

`data/amenities/london_pub_website_hours_dogs.json` holds the dog policy and
opening hours that a pub's own page states. `npm run harvest:pub-website-hours-dogs`
reads the page texts the amenity harvest kept, with no fetch and no model call.
The [Context.dev London harvest](harvest/contextdev-whats-on/README.md) also publishes
opening hours from fresh permitted pages into this same file. Each row keeps the page, the day it
was read and the passage that states each fact. The
[product features](../README.md#features) describe their display.
The [CLI header](../scripts/harvest/pub-website-amenities/hours-and-dogs.mjs)
owns the checkpoint, carry-forward and publication rules.

The 2026-09-04 re-collection read 964 pages with no errors and re-observed 2,624
of the 2,788 priced rows (94.1%); 55 prices had moved. At that time the other
164 priced rows kept their figures: 67 of them (the outer-London gazetteer and OSM rows)
never came from this publisher at all, and the rest are pubs or pints the source
no longer states. That run recorded no per-row read, so the rows it re-read are
dated by what was recorded: the first full extract (`2026-07-03T23:10:47+00:00`)
for a row whose figure did not move, and `2026-09-04T22:16:47+00:00` for the 55
whose figure did.

The 2026-10-02 re-collection read all 32 borough pages and all 932 pub pages
(964 pages) with data, 3,106 distinct pub and pint observations. It re-observed
2,623 of the 2,787 priced rows (94.1%, above the 85% refusal floor) and moved 0
prices. Those 2,623 rows are dated 2 October 2026, among them Bradley's Spanish
Bar (MAHOU £6.00) and the seven pints the Cheshire Cheese's own page lists on
Crutched Friars (LONDON PRIDE £5.90 among them). The other 164 priced rows
included 65 outer-London gazetteer rows with no recorded price read. Those
figures are now removed, while the venues remain. Four outer-London rows were priced from the pub's own site
(Boom Battle Bar, Small Beer and Langham Working Mens Club on 18 July 2026,
Tattoo Bar on 21 August 2026); and 95 Pint Prices rows whose pub or pint the run
could not match to a figure the source states today, which keep the first full
extract's instant, `2026-07-03T23:10:47+00:00` (10 past midnight on 4 July in
London). The Cheshire Cheese's HEINEKEN
row, read from a second page, is one of them.
The same run found 55 CSV records holding a figure the source does not state:
the 2026-09-04 run had written its moved prices into the CSV by the bundle's
`app_price_id`, onto the wrong records. Each now holds the figure its own pub
states. The bundled JSON was not affected.

The [freshness registry](freshness_registry.json) records 9 November 2026 as the
next Pint Prices collection day. The [published rows from that pass](https://github.com/Singularityszn/pubmax/blob/eca3f781093e5485710d1b82d31cc07b21e7186c/public/data/pint_prices_app_dataset.json)
keep the read date for each pint. The Wellington’s Neck Oil (£8.65) records a
9 November read. Camden Hells at Fox on the Green retains its 2 October read.

## Files

- `borough_pint_prices.csv`: canonical borough extract from visible borough leaderboard rows. Use this for borough-level analysis.
- `pint_prices_app_dataset.csv`: recommended single CSV for building an app. It dedupes the extracted sources into one row per pub/location/pint/price and folds source coverage, boroughs, pub metadata, amenities, and map coordinates into one table.
- `pint_prices_canonical_enriched.csv`: best single clean dataset for building an app. It contains the canonical borough price rows enriched with pub metadata, amenities, and map coordinates.
- `pint_prices_builder_master.csv`: master CSV combining canonical enriched rows, embedded map rows, and individual pub-page rows, with source flags.
- `pub_locations_map_data.csv`: pub/location marker dataset for map layers.
- `borough_leaderboard_pint_prices.csv`: same data as `borough_pint_prices.csv`, retained with the source-specific name.
- `borough_embedded_pint_prices.csv`: rows extracted from each borough page's embedded `pubsData` object. This includes pub metadata, amenities, coordinates, and pints.
- `pub_page_pint_prices.csv`: rows scraped from the 932 individual pub pages listed in the sitemap.
- `all_pint_prices_combined.csv`: stacked borough and pub-page extracts with a `source_dataset` column.
- `summary_by_borough.csv`: canonical borough row and pub counts.
- `summary.json`: scrape counts, borough metadata, and scrape caveats.
- `borough_embedded_pint_prices.json` and `pub_page_pint_prices.json`: JSON copies of the two richer extracts.

## Imported text privacy

`scripts/price_privacy.py` owns text sanitisation for the app builder and JSON
exporter. It clears a `comment` containing a `Drinker:` marker, ignoring case
and allowing whitespace before the colon. It removes email addresses from
`comment`, `note`, `notes`, `description` and `data_quality_notes`. Structured
venue contacts and booking links remain available.

The committed embedded-price and canonical enriched extracts also omit this
personal text. `__tests__/publishedDatasetPrivacy.test.ts` checks publication
privacy and contact preservation.

## Counts

- Sitemap URLs: 1,223
- Borough pages: 32
- Pub pages: 932
- Canonical borough price rows: 3,020
- Canonical enriched rows: 3,020
- Pub-page price rows: 2,258
- Combined rows: 5,278
- App dataset rows: 3,085
- App dataset columns: 51
- Builder master rows: 17,673
- Pub/location map rows: 1,197
- Scrape errors: 0

## Caveat

Use `pint_prices_app_dataset.csv` as the single app-building file and `borough_pint_prices.csv` as the strict borough truth. At scrape time, Havering, Hillingdon, and Redbridge exposed a large embedded `pubsData` object but no visible leaderboard rows, so the app dataset keeps those raw signals in `boroughs_raw_embedded_site_anomaly` and `data_quality_notes` while `boroughs_visible` and `primary_borough` remain the safer app-facing borough fields.

`all_pint_prices_combined.csv` (5,278 rows) and
`pub_locations_map_data.csv` (1,197 rows) preserve scraper evidence. Neither is
a product input. The app builder reads the canonical enriched, embedded-price,
and pub-page extracts listed above, then publishes
`pint_prices_app_dataset.csv`. Quarantine entries keep exact `file:line`
`sourceRows` references into preserved price and location evidence. Some
embedded-only price observations never entered `all_pint_prices_combined.csv`,
so their exact price references point to
`borough_embedded_pint_prices.csv`; every quarantined location points to
`pub_locations_map_data.csv`.

## Postcode-coordinate gate

`npm run validate-data` treats a postcode and map point that identify different
areas as contradictory product data. The gate builds robust outward-code
reference points from the committed UK OpenStreetMap pub extract and fails once
a product row is more than 5 km away. That boundary came from the measured
separation in this dataset: correct rows had a 99th percentile of 3.65 km and
ended at 3.87 km, while the first contradiction started at 5.44 km. A
provenance or quality marker never bypasses the gate.

Genuinely odd but verified geography belongs in
`postcode_coordinate_exceptions.json`. An exception must exactly identify the
app price row, name, full postcode and coordinates, and state why evidence
establishes the row despite the distance. Stale, partial, duplicate, reasonless,
or no-longer-contradictory exceptions fail validation.

Unresolved rows belong in `postcode_coordinate_quarantine.json`. Each `rows`
entry names exactly one `appPriceId`, `pubName`, full `postcode`, `latitude`,
`longitude`, and substantive `reason`. `scripts/build_app_dataset.py` assigns
app price IDs before publication decisions, applies evidence-backed
`postcode_coordinate_corrections.json` decisions, validates every quarantine
entry against the complete pre-publication row, then omits the exact row. It
prints one `[postcode-coordinate quarantine]` line with the reason for every
skip. A stale, partial, duplicate, reasonless, identity-mismatched, or
no-longer-contradictory entry stops the build.

Postcode-coordinate corrections and quarantine are publication decisions. They
do not rewrite source geography. The [imported text policy](#imported-text-privacy)
applies to source text separately. Each successful build writes
`postcode_coordinate_build_report.json`, which fingerprints all committed
inputs and decision registries and records every applied row. `npm run
validate-data` checks those fingerprints and exact dispositions. Editing a
source or registry without rebuilding fails validation instead of silently
dropping or restoring a venue.

Re-collect with `node scripts/refresh_pint_price_observations.mjs`, the only
lane allowed to fetch pint-prices.com. The old Python scraper is retired: it
fetched with `requests` outside `sourcePolicy`, skipped robots.txt and
per-hop redirect permission, and is not a permitted lane. To rebuild the
published artifacts from the committed input files without fetching:

```bash
python3 scripts/build_app_dataset.py
python3 scripts/export_app_dataset_json.py
```

## Shapes

`scripts/lib/priceDatasetValidation.mjs` owns bundled pint-price validation.
`npm run validate-data` rejects duplicate nonblank `app_price_id` values,
nonpositive or nonfinite prices, and priced rows without their own HTTP(S)
source URL and valid read date. Unpriced rows use `price_gbp: null`.

Six committed files are probed by hand often enough to write down. Paths are from the repo root.

| File | Top-level shape | Fields a row carries | Gotcha |
| --- | --- | --- | --- |
| `public/data/pint_prices_app_dataset.json` | bare array | `app_price_id`, `pub_name`, `pint_name`, `price_gbp`, `latitude`, `longitude`, `scraped_at_values` | Not `{rows}`, `{venues}` or `{data}`. `price_gbp` is on every row and is null when that row is not priced. Coordinates are `latitude` / `longitude`. |
| `public/data/venues_slim.json` | `{revision, d, rows, generatedAt}` | `id`, `name`, `lat`, `lng`, `cheapestPrice` | `lat` / `lng`, not `latitude` / `longitude`. `d` identifies the London price snapshot. |
| `public/data/venues_slim.core.json`, `public/data/venues_slim.cell.*.json`, `public/data/cities/*/venues_slim.json`, `public/data/cities/*/venues_slim.core.json` | `{revision, rows}` | `id`, `name`, `lat`, `lng` | London shards also carry `d`. A London cell also carries `hash`, the hash of its rows and their codec tables, without `revision` or `d`. The core has no hash. City packs do not require either. |
| `public/data/venues_slim.manifest.json` | `{version, revision, priceDatasetDigest, grid, shards}` | shard: `id`, `core`, `partition`, `url`, `count`, `bbox`, `rowsHash` | The list is `shards`, not `files` or `cells`. Every London cell but the core names its `rowsHash`, the `hash` its cell carries, and the client reads it as `url?h=<rowsHash>`. The core has none and is read under `?v=<revision>`. `grid` is the step (`originLat`, `originLon`, `latStep`, `lonStep`), not the cells. A city manifest (`public/data/cities/*/venues_slim.manifest.json`) is `{version, revision, shards}` with no `grid`. |
| `data/osm/uk/chunks.json` | object | `chunkStats` rows: `id`, `bbox`, `elements`, `timestamp` | `chunks` is a count, not an array. The cells are `chunkStats`. There is no `grid` key. |
| `data/coffee_pilot/shoreditch.json` | `{version, area, checkedOn, rows}` | `venueId`, `venueName`, `drink`, `priceGbp`, `sourceUrl`, `observedAt`, `standing` | `rows` may be empty. `drink` is `flat white`, `latte` or `matcha latte`. `standing` is `listed`. No `cheapestPrice`. The map's coffee lane reads it through `lib/coffeePilotLoader.ts` and draws each cafe with its own drinks; no pint surface reads it. |

Read London spatial rows through `rowsFromSlimPayload` in `lib/slimPayload.ts`, rather than using `payload.rows` directly. The codec in `lib/slimListingPrices.mjs` owns the compact fields and restores price evidence. The [comparable pint contract](../docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) owns fair-pint derivation and eligibility.

The London shard `d` and manifest `priceDatasetDigest` name the same generated snapshot. A cell read under `?h=` can be a copy that an earlier deploy wrote, with that deploy's `d`: its rows are the rows the manifest names, so the reader takes the snapshot from the manifest. The digest covers the emitted slim rows, ordered venue details and the detail-selection policy. The detail index also holds a digest for each venue's artifact line. `GET /api/venue/[id]` returns the snapshot digest only when that line matches its index entry. A fallback or unverified cached detail returns a null digest.

The builder writes the slim packs and detail artifacts together. Publish matching outputs from the same run. The [Tonight feature guide](../README.md#features) owns answer-card disclosures and nearby-search fallback behaviour.
