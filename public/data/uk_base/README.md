# UK base shards

The map streams UK `amenity=pub` and `amenity=bar` rows one grid cell at a
time. Republic of Ireland `amenity=pub` rows join the same shards with an `"ie"`
flag: their ids are `venue-ie-*`, their listed prices are formatted in euros,
and their overview cells carry counts only because the bubble formatter prints
pounds. Published rows retain any matched curated owner so the client can
deduplicate against what is actually loaded.

Shard JSON is generated. This README is hand-written and survives rebuilds.
`npm run build:uk-base` rebuilds the shards from `data/osm/uk/uk_osm_pubs.json`
and the `bar` kind of `data/osm/uk/uk_osm_venues_drink.json`, and then
`places.json` from the raw Overpass chunks beside it; it also runs inside
`build` and `prevalidate-data`.

## What is here

```
manifest.json                         # active { version, urlPrefix, grid, generatedFrom, shards[] }
packs/<generation>/<lat>_<lon>.json  # immutable cell: { version, cell, pubs[] }
places.json                           # lazy chooser search index from pub locality tags
names/<lat>_<lon>.json                # place names in one half-degree cell; names/index.json lists the cells
overview.json                         # zoomed-out counts: [lat, lng, named rows] per shard, and its lowest listed pint
curated-reviewed-keys.json            # reviewed price keys for uniquely matched curated venues
```

A name row is `[name, lat, lng, reach in km]`, with a trailing 1 for an area of a big
city. `lib/localPlaceName.ts` reads them to name a view that no night area claims. The
names come from the OSM place points in `data/osm/uk/uk_place_nodes.json`. They change
only when `npm run fetch:uk-places` and `npm run build:uk-names` run, not in a build.
The map asks for a cell, never for the reader's exact point.

A shard row is a tuple, not an object:
`[osmRef, name, address, lat, lng, curatedVenueId]`, plus trailing flags
`"bar"` where OSM states a bar and `"ie"` for a Republic of Ireland row. The shard's optional `estimates` array aligns with `pubs`.
An empty tuple means no estimate. Cached shards can use `null` for the same purpose.
Each nonempty tuple gives a price in pence, basis index, sample size
and area or radius. The basis index reads the shard's `estimateBases` array. A different basis date follows when needed.
Pub and bar tuples keep their original lengths.
The optional `listedPints` object maps an OSM reference to a tuple of price in
pence and an index into the shard's `listedDays` array of observation dates. The builder selects current, explicitly measured
pints from the UK price bundle. The map applies the expiry check when it reads them.
The shard carries the bundle generation date. The decoder and the `venue-uk-…` id salting live in
[`lib/ukBasePubs.ts`](../../../lib/ukBasePubs.ts);
`__tests__/ukBasePubs.test.ts` pins the shape and
`__tests__/ukBaseBars.test.ts` fences the seed counts and the cell size.

OSM is not a price source. Listed pints and estimates come from the UK price
bundle, and Irish listed pints come from `public/data/ie_prices/rows.json`. Estimate pins stay grey. Price display follows the
[base-pub price-read contract](../../../docs/rules/lib-prices-trust-and-drinks.md#base-pub-price-reads).
A bar reads as a bar in the
sheet and in the map list, because a bar called a pub is a claim a reader can
check on the pavement.

A cell over the 150 KB per-viewport budget is CUT IN FOUR on a grid of half the
step rather than shipped fat, and its parts carry one more decimal in their ids
(`51.500_-0.250`). Central London is the one cell that needs it. The client
never derives a cell - it reads the manifest and intersects bboxes - so a finer
cell costs the phone no new maths.

An area is promoted into the curated layer by cutting its pubs out of this
snapshot into a city pack (`data/cities/README.md`). The shard builder then
records the owning curated venue on each promoted row by exact OSM id, so the
base pin is suppressed while the curated pin is drawable. Nothing is removed:
a `venue-uk-*` id stays resolvable and its community prices stay reachable.
`data/uk_base_joined_ids.json` holds the owner of each such row for the server,
so prices, photos, ratings and saves written under the base id are read at the
pub that owns it. Listed prices stay with the id they were published for.

A London pub that neither the seed's `curatedRef` nor an OSM id gives to a
curated venue still goes to one when the two spell one name two ways: "&" for
"and", "The", "Public House" or an apostrophe ("The King & Queen" and "The
King and Queen"). That match is a near name, which is weaker evidence than the
exact name `curatedRef` needs, so it holds only within 45 m, the gate the fuzzy
merge in `canonicalize:venues` uses (`nearNameOwnerIndex` in
[`lib/outerLondonOwnership.mjs`](../../../lib/outerLondonOwnership.mjs)). Pin:
`__tests__/ukBaseNearNameOwners.test.ts`.

Two pubs can share a name on neighbouring streets.
[`lib/reviewedSeparatePubs.json`](../../../lib/reviewedSeparatePubs.json) names
each such pair, with the two websites that state two addresses and the day they
were read. No name match joins a pair on that list:
[`areReviewedSeparatePubs`](../../../lib/reviewedSeparatePubs.mjs) is the one owner
of the rule, and each new matcher must ask it.

After you add a pair, run these steps in order. Each one reads what an earlier
one wrote, and none of them uses the network. No stored file needs a hand edit:
the bundle builder, the index and the pub page read a stored row's curated venue
through the same rule.

1. `npm run fetch:uk-pubs -- --apply-reviewed` drops the pair's `curatedRef`
   from the committed seed.
2. `python3 scripts/build_app_dataset.py` records the new seed in
   `data/postcode_coordinate_build_report.json`. The price CSV does not change.
3. `npm run harvest:pub-website-amenities -- --restamp --venue=<notVenueId>`
   takes the wrong pub's amenities off the curated pub.
4. `npm run build:osm-fhrs-links` and `npm run build:osm-wikidata-links` drop
   the curated pub's hygiene and Wikidata links. The hygiene and Wikidata packs
   are keyed by their own ids, so they do not change.
5. `npm run build:slim`
6. `npm run build:uk-base`, `npm run build:uk-price-bundle` and
   `npm run build:uk-base` again, because each reads the other.
7. `npm run build:slim`, `npm run build:uk-price-bundle` and
   `npm run build:uk-base` once more, because the curated index and the bundle
   read each other too. Without this step some estimates stay wrong.
8. `npm run build:heritage-listings -- --offline` reads the owners that the base
   shards publish, so it comes after them.
9. `npm run build:map-search`, `npm run build:nonbeer-listed-index` and
   `npm run build:last-orders`
10. `npm run harvest:uk-record-publications` records the new bundle hash.
11. `node scripts/validate-data.mjs`

The builders merge a named pub's way or relation into the nearest node with
the same normalised name. The node must be within 50 m.
The node keeps its name, position, address and curated owner. It inherits the
duplicate's address or owner only when its own value is empty.
[`mergeOsmTwins`](../../../scripts/lib/ukBaseOsmTwins.mjs) owns this match.

The shard build records the removed ID as an alias of the node's ID through the
publication process below. Node-to-node duplicates remain separate.

A refresh REMOVES a base row when OSM deletes the object, and the shard build
is where that removal is published, so the build records the id's identity
work in the same step. It compares the rows it publishes with the rows
already published and writes every dropped id to
`public/data/uk_base_venue_id_aliases.json`
([`scripts/lib/ukBaseVenueIdAliases.mjs`](../../../scripts/lib/ukBaseVenueIdAliases.mjs)).
The same pub redrawn as a new OSM object, under the same name within 50 m, is
an alias to its new id. A row a still-listed curated venue owned is an alias to
that curated venue. A pub with neither is kept as a retired record with its
name, address and last point, so a saved pub, a drop or a crawl stop still
names it, noted as possibly closed, while the map no longer lists it. A build
that would leave a dropped id resolving to nothing fails. `lib/venueAliases.ts`
reads the file beside the city alias files, and an id that comes back to OSM
leaves it. Every store read keyed by a venue id (saves, drops and their
confirmations, community prices, venue signals, provisional price marks, price
trust, crowd readings, ratings, photos, visit reports, weather tips, presence,
wanted fulfilment, operator claims and operator proposals) reads
the rows stored under the venue's former ids too, through `storedVenueIds()` in
`lib/venueAliases.ts`. The readers merge the three alias files into one map and
point every id at the end of its chain through `flattenVenueAliasChains()` in
`lib/venueAliasesFile.mjs`, so `A -> B -> C` reads `A -> C`. A cycle is refused:
the build fails on one and a reader treats it as an unreadable alias set. The
build stages the alias file and swaps it in only after the shards publish, so a
failed publish leaves the old shards and the old aliases together. Commit the
file with the shards.

Community-price visibility binds to that same salted id. The settled viewport
asks for marked ids only, then `lib/ukBasePubs.ts` adds the mark to in-memory
GeoJSON. No community state joins a shard tuple, and the mark remains separate
from every price-authority surface.

`manifest.json` stores the immutable pack URL prefix once. The UK decoder
expands each cell id to a URL before passing it to the same `ShardManifest`
parser [`lib/slimShards.ts`](../../../lib/slimShards.ts) already defines, so
the curated slim manifest keeps its required per-shard URLs and validation.

`overview.json` is what the map draws below the zoom gate, where no shard is
fetched: one point per shard with named pubs or bars, at a named member's exact
position, with the named row count. MapLibre clusters these points into bubbles.
The `pints` array aligns with `cells`. Each entry is `0` or the lowest listed pint in
pence, the number of pubs with a listed pint, and an area name. A priced point stands at
its cheapest pub, so a tap lands there. The price reads the shard's `listedPints` alone,
never an estimate, and leaves out every pub with a closure on record. The area name is
the town in that pub's address, else the nearest place within 5 km, else the pub's name.
A bubble with no listed pint shows its count alone.
Unnamed pubs are excluded because their pins appear only from zoom 16.
The total equals the manifest count minus the unnamed rows. It is generated from the
published shards by `scripts/build_uk_base_overview.mjs` (inside
`npm run build:uk-base`), and `scripts/validate-data.mjs` rebuilds it and fails
when the committed file differs.
The overview covers the whole UK, including areas with curated clusters
(`lib/ukBaseOverview.ts`).
It loads only below the zoom gate, after the
[first-pin hold](../../../lib/mapFirstPinStreams.ts) ends.

`places.json` is a navigation index, not a coverage count. It is generated by
`scripts/build_uk_place_index.mjs` from `addr:city`, `addr:town`,
`addr:village`, `addr:place`, and `addr:suburb` tags already attached to pubs
in the committed UK Overpass snapshots. Equal names more than 30 km apart stay
separate, and each result points at a real source pub nearest the locality
median. Its point has four decimals, which is 11 m. The city picker, `/places`, loads the file through
`lib/useUkPlaceIndex.ts` only after someone searches, and only when no city row
matches the query. No
pub count or price claim is derived from it.

National **pub name** search is a separate server index
(`data/generated/uk_pub_search.json`, built by
`scripts/build_uk_pub_search_index.mjs` inside `npm run build:uk-base`).
`GET /api/map-search` opens that file; the browser never downloads the
country-wide pack. See `docs/prd/UK_MAP_COVERAGE_AND_SEARCH_PRD.md`.

The national index uses the twin merge described above and omits the
curated-owner column, keeping five-column tuples with any inherited address.

That index is built from the pub pack alone. Folding the bars in would carry it
past its own 3.25 MB ceiling, and a ceiling comes down, never up, so national
name search for bars needs a smaller row format first. Bars already in the
streamed viewport are matched by the resident client search
(`lib/ukBasePubSearch.ts`).

Each build installs a new immutable generation, then atomically replaces only
`manifest.json`. A crash before that final rename leaves the previous manifest
and all files it references available. After the manifest switches, the prior
generation is removed so the published tree contains exactly one pack.

## What is deliberately absent

- **Recorded prices.** OSM is not a price source (`data/osm/uk/README.md`).
  Modelled estimates are separate from recorded prices and pin colour.
- **Duplicate individual pins.** A recorded curated owner suppresses its base row only
  while that exact curated venue is drawable. Outside the loaded city, the base
  row remains available. OSM twin rows merge during generation, as described
  above.

## Budgets

Enforced by both the builder and `scripts/validate-data.mjs`, which also checks
that every pub sits inside its own cell's bbox (a pub outside it would be
invisible rather than loudly broken), that ids are unique, and that no base id
collides with a `venues_slim` id. `places.json` is held to its own smaller
budget in the same two places, because a picker fetches it whole. The
manifest and generated files own current counts and sizes;
`npm run build:uk-base` prints the payload summary.

## Licence / attribution

OpenStreetMap data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
licensed under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/).
The unverified pub sheet carries this attribution in the UI, and the map corner
credits OpenStreetMap contributors for all OSM-derived pub data
(`OSM_ATTRIBUTION` in `components/map/canvas/tokens.ts`, pinned by
`__tests__/mapOsmAttribution.test.ts`).

The place-search index uses the same OpenStreetMap snapshots and ODbL 1.0
licence. It adds no geography provider or runtime geocoding request. Neither city
picker draws a map, so each one prints the credit under the place names it shows
(`components/city/PlaceIndexCredit.tsx`), the way `/near` does for its desk pack.
