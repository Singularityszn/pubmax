# Ireland OSM pub and bar seed packs

Source: an Overpass Turbo export (`IrishPubs.geojson`, generator `overpass-turbo`,
timestamp `2026-12-25T12:36:02Z`). Licence: ODbL 1.0, © OpenStreetMap
contributors. The map attribution rule covers the ODbL credit when these packs
are used.

The export covers the Republic of Ireland only. Northern Ireland stays in
`data/osm/uk/`, where the United Kingdom area filter already includes it.

- `ie_osm_pubs.json` - 4,237 named `amenity=pub` features.
- `ie_osm_bars.json` - 761 named `amenity=bar` features.
- The export had 267 unnamed features. They are omitted the same way the named
  UK pack omits its unnamed pubs.
- The raw export held phone and email tags. It is not committed because no
  committed OSM file carries pub contact details. The packs keep the same
  normalized fields as the UK pack, plus `menuUrl` from `website:menu` when
  present.

The named pubs join `public/data/uk_base/` as `venue-ie-*` rows with the `"ie"`
flag. Ireland price reads are staged under ignored
`data-harvest/contextdev-price-ie/` and bundled for the app in
`public/data/ie_prices/rows.json` with `priceEur` rows. The app's base map and
venue sheet format those prices in euros. The friend-supplied extra venues in
`data/ie_prices/friend-pubs.json` join as `gp-` rows: EUR ones under
`venue-ie-gp-*` and GBP ones under `venue-uk-gp-*`. The remaining unpriced
Ireland bars are not in the base shards yet because the total shard budget is
fixed.
