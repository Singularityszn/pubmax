# Map URL parameters

This page lists every query, hash, and route parameter that the map honours.
Each parameter has one owner file. Read that file for the exact logic.

The map builds its state from the URL in layers:

- `lib/crawlUrl.ts` decodes and encodes the crawl-planner state (`mode`,
  `style`, filters, `pubs`, `sel`, and more) as one unit.
- `components/map/useCrawlUrl.ts` writes that encoded state back to the
  address bar on a 300 ms debounce, and carries a fixed set of "owned
  passthrough" params through each rewrite so they do not get dropped.
- `lib/mapUrlIntent.ts` owns the URL-only predicates that identify an
  intentional arrival. The city suggestion and first-run prompts use them
  to avoid interrupting that arrival. `lib/explicitMapIntent.ts` adds restored
  planning and mobile-session intent for first-run onboarding.
- `lib/mapFirstVisitArrival.ts` adds the planner handoff params to that
  answer for the first-visit arrival card. See "First-visit arrival card"
  below.
- A few params are read directly with `searchParams.get(...)` outside the
  crawl-planner system, in `components/PubMap.tsx` and
  `components/map/pubmap/useMapSurfaceNavigation.ts`.
- `app/map/page.tsx` and `app/map/[city]/page.tsx` read `place`, `lat`,
  `lng`, `band`, `crawl`, and `pubs` on the server, mainly to build page
  metadata and the Open Graph image.

The city that loads is selected by the Next.js route segment (`/map/[city]`).
The `/map` route loads London. Crawl-state rewrites preserve the pathname.
Legacy `/map/uk` and `/map/uk/1` routes redirect permanently to `/map?uk=1`
through `next.config.mjs`.

## Browser preview parameters

These parameters also apply to Home and pages with shared navigation.
The [README](../README.md#features) owns the selector's controls and feature availability.
[`lib/wildMode.ts`](../lib/wildMode.ts) owns the existing `wild` master switch.
[`lib/wildNightPreview.ts`](../lib/wildNightPreview.ts) owns `wildpreview` and the accepted idea keys.

`wildpreview` replaces the browser's saved selection with the requested idea.
Without that parameter, the saved selection applies.
`wildpreview=off`, an unknown value, or an old `wildpreview=pub-tarot` link clears the selection.
Selecting an idea does not enable the master switch.
`useWildNightPreview` permits an idea only when both the master switch and that idea's selection are on.
The selector does not change the existing master-only design previews.

The shared navigation observer also adopts query-only client navigation while the page stays mounted.
An explicit preview-off or master-off URL prevents the selected idea from rendering before adoption finishes.
The preview consumer removes every `wildpreview` parameter with `history.replaceState`.
It preserves unrelated query bytes, the pathname, the hash, the history state, and the history length.
The master switch removes its own parameter separately.
If the browser blocks history changes, the URL can retain the parameter after adoption.

The choice belongs to this browser on this device and survives account changes.
Storage events update other tabs, including preview removal and cleared storage.
If preview storage fails, an in-memory choice lasts only for the current document.
If master-switch storage also fails, the master stays off and the selector remains hidden.
These preferences provide no access-control boundary.

## History and filter synchronisation

`useMapOpeningArrival` reads the opening URL once per mounted map. Later `q`
and `sel` history writes do not change the opening location decision or restart
the opening venue loader.

`useMapSurfaceNavigation` owns the map's sheet history. When Back, Forward,
or Home traverses related sheet entries on the same pathname, it calls the
synchronisation callback returned by `useCrawlUrlSync`. That callback cancels
pending debounced writes and copies the current crawl filters, ordered stops,
and crawl identity onto the landed URL in one replacement. An edited route
clears the old `crawl` identity so reload restores its `pubs` instead. While
arrival hydration is pending, an incoming `crawl` survives until the map can
resolve it. Selection, contribution intent, place context, and the
hash stay with the landed entry, so a closed venue is not reopened by a stale
write. This also applies when reopening an earlier sheet produced a trail of
the same length.
Before it pushes a new sheet entry, `useMapSurfaceNavigation` calls the same
callback so the new entry inherits current crawl state.

`plan=1` opens the planner on arrival. Otherwise, a seeded build mode or a
`mode` parameter opens it, except for drink-shape, curated-crawl, and borough
browse arrivals. A style preference or stop list alone does not open it.
`lib/mapArrival.ts` owns these arrival rules.

`mapSurfaceSearch` in `lib/mapSurfaceState.ts` removes `plan` and any `mode`
that would reopen the planner whenever the visible sheet is not the planner.
A planner earlier in the history trail does not count as visible.
Surface navigation, debounced crawl writes, and landed-entry writes apply this rule.
Planner arrivals retain their original URL on the planner entry, above a map
root URL with no planner activation. Back can restore that planner entry.

Closing the planner preserves style, other filters, and ordered stops.
Style is a map preference, so a closed planner stays closed after reloading
`/map?style=heritage&max=6`.
Regression cases live in `__tests__/mapSurfaceHistory.test.ts` and
`e2e/map-surface-history.spec.ts`.

Separate route visits and earlier root entries keep their own URLs. A clean
arrival restored from a saved session stays clean until the reader changes
the crawl state. Opening the planner locally does not add `plan=1` or end that
hold. Saved session filters and area can return, including filters that
`encodeCrawl` does not represent. A viewport returns
only under the [saved map view rules](#saved-map-views-and-location-privacy). A
saved venue selection does not reopen its sheet. Initial selection comes from
the URL or a resume seed (`restoredSessionFrame` in `lib/pubMap.ts`).
Regression cases live in
[`mapCrawlUrlSync.test.tsx`](../__tests__/mapCrawlUrlSync.test.tsx).

Walking-route links also reach a map that stays mounted during client navigation.
`useMapPlanCoordinator` identifies each incoming history entry separately from its ordered stops.
A new external entry adopts its requested route, makes the walk visible and clears the previous curated-crawl identity.
This also applies when consecutive external entries name the same walk.
Without `sel`, the link closes the old venue selection and makes the landed entry the map's root.
With `sel`, it selects that pub within the linked walk.
`useCrawlUrlSync` stamps its own history writes with `pubmaxCrawlUrl`.
Those writes cannot restore a hidden walk or replace the reader's edited stops.
Pending writes retain their originating history entry and yield to a new external walking-route entry, including the same walk.
`buildCrawlMapHref` in `lib/crawlUrl.ts` selects the stops' city path and rejects mixed-city lists or fewer than two stops.
Curated links also resolve through `useCuratedCrawlHydration`, including links with `crawl` and no `pubs`.
`lib/mapSeedCrawl.ts` resolves the catalogue entry on arrival and after mounted-map navigation.
Fixed walks use that entry's `walk.stops` and `walk.path`, rather than pub IDs.
Regression cases live in `__tests__/mapWalkingRouteAdoption.test.tsx`.
`e2e/christmas-walk.spec.ts` checks that a shared curated walk link shows all its stops when the map scripts do not load.

The [map camera and search contract](rules/components-map-canvas-and-pins.md#a-camera-move-has-an-owner-and-the-map-a-reader-is-looking-at-loads-first)
owns query framing, surrounding price pins, and sheet behavior after reload.

## Saved map views and location privacy

The tab remembers one settled view from a deliberate pan, zoom or place selection.
Back, Explore and reload can reuse it for a clean arrival in the same city.
A shared link takes precedence. The tab stores no trail and writes no coordinates into the URL or browser history.
Every location request goes through `requestCurrentPosition` or `watchCurrentPosition` in `lib/mapLocationExposure.ts`.
It clears the tab view before the answer, so a grant, a refusal and a failure end it alike.
The tab then keeps a boolean marker, never coordinates, and stores or restores no view until it closes.

Mark this spot opens Choose an area. Only Save spot stores a name and an exact view.
Guest marks stay in the tab. Signed-in marks stay in this browser under the account and city.
They never become public destinations or analytics properties. Choose an area lists and removes them.

The persistent resume and mobile session stores still require an explicit public-place selection.
A gesture or a later automatic move invalidates that authorisation.
The opening-location check, Near me, travel-location requests and automatic log-picker lookup clear the camera before a location answer arrives.
A location watch or a location received from another map control also clears it.
These events cancel pending camera saves and restores.

The app deletes the old exact-coordinate opening-location cache instead of using it as a fallback.
Without a current location answer or an explicit destination, the opening map uses the city's default view.
The resume and mobile stores discard cameras without valid public-place provenance.
Public venue rows, filters and chosen areas remain available independently of the camera.
Public venue rows can restore even when a location update cancels an outstanding camera restore.

`lib/mapCameraProvenance.ts` owns camera authorisation.
`lib/mapResume.ts` and `lib/mobileShell.ts` enforce it in browser storage.
Regression coverage lives in `__tests__/mapCameraProvenance.test.ts`, `__tests__/mapResume.test.ts`,
`__tests__/mobileShell.test.ts` and `__tests__/mapReaderLocationExposure.test.tsx`.

## Named area arrivals

Places area links use `/map?area=piccadilly-soho` for London and
`/map/{city}?area={slug}` for another city. `lib/mapAreaArrival.ts` resolves the
slug against that city's published areas. Unknown slugs and slugs from another
city have no area target. The name and coordinates come from that catalogue.

A valid area opens at the area's centre and the normal area zoom. It takes
precedence over saved viewports. Once the map and venue data are ready, it uses
the same area selection action as map search to open the area's pubs. It does
not use `q`, which filters venue names and other venue text.

The area value survives crawl URL synchronisation until a venue query or
selection replaces it. A different area selection updates it. If a link has
both `area` and a non-empty `q` or `sel`, the venue query or selection wins.
A later page load resolves the area against the current city catalogue.
These links do not require a separate server-rendered map document. The
[area-root contract](specs/governed-priced-landings/PRODUCT.md#the-area-root-areaarea)
owns `/area/{area}` redirects.

## Fail-soft for an unknown `?sel=`

An unknown `sel` value never breaks the map. `lib/pubMap.ts` computes a
`MapSelectionNotice`. When the venue lookup returns "missing", the map shows
the notice `"That pub is not one we know."` (`UNKNOWN_MAP_SELECTION_NOTE`).
When the lookup itself fails, it shows `"We could not check that pub right
now."` (`MAP_SELECTION_LOOKUP_FAILED_NOTE`). Either way, the map stays open
and the reader can dismiss the notice.

If a curated venue is absent from the loaded index and its full-record lookup
fails, the loading sheet closes instead of waiting indefinitely.
The failed lookup keeps `sel`, so a later allowed lookup can recover the selection.

A UK base pub id (`venue-uk-*`) needs no `at` hint to open. Without one, the
cold restore asks `/api/uk-base/[id]` for the record. An id that the pack does
not hold and that no venue alias owns shows the unknown notice and drops
`sel`. A lookup that fails keeps `sel` with the sheet shut and shows the
could-not-check notice, so a reload asks again (`ukBaseRestoreFor` and
`ukBaseRestoreFailureNotice` in `lib/pubMap.ts`).

## First-visit arrival card

The [fair-pint arrival policy](rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival)
owns London's replacement card. The
[location card policy](rules/components-sheets-chrome-and-navigation.md#the-phone-map-rests-on-one-explore-dock-and-a-pin-tap-answers-with-one-card)
owns `MapArrivalCard` elsewhere, including its timing, location conditions, and dismissal window.

`searchSuppressesMapFirstVisitArrival` (`lib/mapFirstVisitArrival.ts`) holds
the card back for an arrival that already has its own question. It is
`searchHasExplicitMapIntent` (a deep-linked venue, query, place, crawl, and
the other intentional arrivals in `lib/mapUrlIntent.ts`) plus the three
planner handoff params `query`, `occasion`, and `describe`
(`lib/mapArrivalParams.ts`). The map reads their presence to stay quiet, never their values.

The London fair-pint card instead uses `fairPintSearchSuppresses` in
`lib/fairPint.ts`. It reads the shared arrival keys but allows `max` alone.
It also suppresses the card for the presence of `place` or `uk`, even when their values are invalid.

The card shares the interruptive prompt budget described in
[`docs/PROMPT_ORCHESTRATION.md`](PROMPT_ORCHESTRATION.md). Analytics has no popup.

## Parameter table

| Param | Values | Owner file | What it does | Decode fallback behaviour | Round-trip |
|---|---|---|---|---|---|
| `area` | A published area slug for the route's city | `lib/mapAreaArrival.ts` | Opens the named area and its pubs. Its coordinates take precedence over saved viewports. | Unknown and wrong-city slugs have no area target. | Preserved by `components/map/useCrawlUrl.ts`. |
| `mode` | `suggest` (default) or `build` | `lib/crawlUrl.ts` | Sets the crawl planner to suggestion mode or build mode. | Any other value is ignored. The state stays `suggest`. See [History and filter synchronisation](#history-and-filter-synchronisation) for planner opening rules. | `encodeCrawl` omits the default `suggest`. URL writes also apply the visible-sheet rule above. |
| `style` | One of `balanced`, `cheapest`, `heritage`, `writerTrail`, `beerGarden`, `sports`, `dateNight` | `lib/crawlUrl.ts` | Picks the crawl-style filter preset. | A value outside this set is ignored. No style is applied. | Yes, same debounced sync as `mode`. |
| `max` | Number | `lib/crawlUrl.ts` | Sets the maximum pint price filter. | Clamped to 3 to `NO_PINT_PRICE_CAP`, then passed through `appliedPintPriceCap` in `lib/pintPriceCaps.ts`. That owner preserves exact dial caps and snaps other values. A non-numeric value is ignored. | Yes, same debounced sync. |
| `stops` | Number | `lib/crawlUrl.ts` | Sets the number of crawl stops. | Clamped to 4 to 7 and rounded. | Yes, same debounced sync. |
| `win` | Number | `lib/crawlUrl.ts` | Sets the crawl time window, in minutes. | Clamped to 15 to 30. | Yes, same debounced sync. |
| `drops` | `1` | `lib/crawlUrl.ts` | Requires venues with a live Pint Drop. | Only `1` turns the filter on. Any other value or absence leaves it off. | Yes, same debounced sync. Omitted when off. |
| `low` | `1` | `lib/crawlUrl.ts` | Requires a non-alcoholic option at each stop. | Only `1` turns the filter on. | Yes, same debounced sync. Omitted when off. |
| `cocktails` | `1` | `lib/crawlUrl.ts` | Requires a cocktail option at each stop. Also set implicitly when `drink=cocktail` or a matched cocktail brand is present. | Only `1` turns the filter on. | Yes, same debounced sync. Omitted when off. |
| `food` | `1` | `lib/crawlUrl.ts` | Requires a food option at each stop. | Only `1` turns the filter on. | Yes, same debounced sync. Omitted when off. |
| `q` | Free text | `lib/crawlUrl.ts` | Free-text search query. | Trimmed and cut to 80 characters. Omitted when empty after trim. | Yes, same debounced sync. |
| `drink` | A drink category id, or `low-no` / `non-alcoholic` | `lib/crawlUrl.ts` | Sets the drink-category lens. `low-no` and `non-alcoholic` also turn on the non-alcoholic filter and imply the mocktail alt style. | Parsed by `parseDrinkCategoryParam` (`lib/drinkBrands.ts`). An unmatched value leaves no category set. | Yes, same debounced sync. Only encodes a category allowed on the map (`isMapLensDrinkCategory`, `lib/drinks.ts`, excludes `other`). The default Beer lane is omitted. A valid completed unrefined Beer share (not a drink-shape arrival under `isDrinkShapeArrival`, `lib/mapArrival.ts`) reopens mapped and keeps explicit `drink=beer` through initial curated catalogue resolution. A later plan change releases it. The Food and No-alcohol views stand the drink filters down, so the synced URL drops `drink`, `sub`, `brand` and `topshelf`. The route header Copy link puts back the drink held when the reader left All (`linkWithMapPlanDrinkSelection`, `lib/mapPlanDrinkPresentation.ts`). |
| `brand` | A drink brand id | `lib/crawlUrl.ts` | Sets a drink-brand filter. A matched brand can also imply its category and cocktail flag when `drink=` is absent or does not match. | Normalised and matched by `normalizeBrandQuery` and `findBrand` (`lib/drinkBrands.ts`). `findBrand` reads the map lens catalogue first, then the canonical draught pints in `lib/beers.ts`, so a beer outside the lens (`pravha`) also resolves and keeps the `beer` category. An unmatched value leaves no brand set. | Yes, same debounced sync. |
| `sub` | A drink subtype id | `lib/crawlUrl.ts` | Sets a drink-subtype filter under the resolved category. | Parsed by `parseDrinkSubtypeParam` (`lib/drinkSubtypes.ts`). Only kept when it agrees with the resolved category. | Yes, same debounced sync. |
| `topshelf` | `1` | `lib/crawlUrl.ts` | Restricts the drink category to top-shelf options only. | Only decoded when a drink category is also resolved. | Yes, same debounced sync. Only encoded when both the flag and the category are set. |
| `zone` | `1` to `6`, or `all` | `lib/crawlUrl.ts` | Filters to a London travel zone. | Parsed by `parseZoneParam` (`lib/zones.ts`). `all` or an unrecognised value means no zone filter. | Yes, same debounced sync. `all` is never encoded. |
| `pubs` | Comma-separated venue ids | `lib/crawlUrl.ts` | The ordered stop list of a built crawl. | Split on comma, trimmed, blank entries dropped. | Yes, same debounced sync. |
| `sel` | A venue id | `lib/crawlUrl.ts` (initial state), `components/map/pubmap/useSelParamSync.ts` (live sync), `components/map/pubmap/useMapSurfaceNavigation.ts` (history owner), `lib/mapSelectionHistory.ts` (URL and sentinel helpers), `lib/venueMapUrl.ts` (deep-link builder) | Selects the inspected venue on the map. | An id that does not resolve to a known venue never breaks the map. See "Fail-soft for an unknown `?sel=`" above. | `useMapSurfaceNavigation` owns selection history. `useSelParamSync` handles incoming client navigation, but leaves already-owned Back and Forward entries to that owner so restoration adds no duplicate entry. |
| `band` | A story-band id | `lib/crawlUrl.ts` | Sets the active story-band. Not checked against the band list in this module; an unknown id simply shows no band elsewhere. | Trimmed only. No validation here. | Yes, same debounced sync. |
| `landmark` | A landmark chapter id | `lib/crawlUrl.ts` (decoding), `components/map/pubmap/useMapSurfaceNavigation.ts` (history owner) | Deep-links to a landmark chapter. | Trimmed only. No validation here. | Surface navigation writes the visible story's id when it commits the history entry. It clears the parameter when the visible sheet is not a story, including after Home. Debounced crawl sync preserves an active story. |
| `alt` | One of `pint`, `food`, `coffee`, `mocktail` | `lib/crawlUrl.ts` | Sets the alt crawl style. | A value outside this set is ignored. The state stays the default, `pint`. | Yes, same debounced sync. Omitted when it is the default `pint`. |
| `crawl` | A curated crawl id | `lib/crawlUrl.ts` (encoding), `lib/mapSeedCrawl.ts` (catalogue resolution) | Loads a named curated pub crawl or fixed walk, including without `pubs`. | Passed through `normalizeCrawlId`: lower-cased, non-alphanumeric runs become a dash, leading and trailing dashes trimmed, cut to 80 characters. Never throws on a malformed id. | Written with the current stops. See [History and filter synchronisation](#history-and-filter-synchronisation) for identity clearing and pending hydration. |
| `log` | `1` | `lib/mapUrlIntent.ts` (predicate), `lib/mapLogIntent.ts` (composer) | Arms the legacy Pint Drop composer for a resolved pub, or asks the reader to choose a pub. | Only the exact value `1` counts. Any other value, or absence, is false. | Preserved through crawl-state rewrites while active. Leaving the flow clears it and its `price` seed; dismissal does not block a new request. |
| `pintDropReturn` | UUID v4 | `lib/pintDropDraft.ts`, `lib/accountClaimReturnTo.ts` | Restores a locally stored signed-out Pint Drop draft after sign-in. | Requires a matching stored token and venue within 30 minutes. Missing or mismatched tokens do not consume a valid handoff. A URL alone cannot restore a draft. | Preserved through crawl-state rewrites. A matching return consumes the stored handoff once. Account departure follows the [identity cleanup rule](rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device). |
| `contribute` | `price` | `lib/priceContributionIntent.ts` | Requests the selected pub's category price form, or opens the pub picker until a pub is selected. `VenueInspector` handles sign-in and form entry. | Only the exact value `price` requests the flow. It grants no write permission. | Preserves city, drink, and pub through sign-in. Bound to the first opened pub through deselection; form entry, Home, picker dismissal, or another pub outside the restored picker retires it. Back to the held price picker allows a new pub choice. |
| `table` | A digit-only crew size accepted by `parseTableRequestPartySize` in `lib/tableRequests.ts` | `lib/tableRequestIntent.ts` | With `sel`, opens the coming-soon dialog without sign-in when requests are off. When live, it prefills the selected pub's form with the crew size. `venueTableRequestUrl` preserves the pub's city map path. | An invalid size or a non-pub consumes `table` without opening either dialog. Without a matching `sel`, the sheet ignores it. | Crawl sync preserves it only for the same selection. Opening either dialog or dismissing the gate removes it. Sign-in and handle setup retain it through `/u/you?returnTo=`. A clean map entry or a new browse selection removes it, so another pub cannot inherit the request. |
| `meet` | A 24-hour London time, `HH:MM` | `lib/summonMates.ts` | With `sel`, shows the summon line "Meet here at <time>." on the selected pub's action card. `venueSummonUrl` builds it beside the city-aware pub link. | A malformed time, a non-pub, or a `sel` for another pub shows nothing. | Same as `table`: crawl sync keeps it only for the same selection, and a new browse selection or a clean map entry removes it. |
| `plan` | `1` | `lib/mapArrival.ts` (arrival), `lib/mapSurfaceState.ts` (visible-sheet URL rule) | Requests the planner on first paint. | See [History and filter synchronisation](#history-and-filter-synchronisation) for opening and closure rules. Other values fall through to the ordinary arrival rules. | Subject to the visible-sheet rule above. |
| `accept` | `1` | `lib/mapAcceptance.ts` | Requests the accepted-arrival receipt for `sel`. URL text is not acceptance authority. | Counts only when `sel`, `src`, city, and a live stored PlanningIntent agree. A forged, mismatched, or expired marker is ordinary browsing. | Preserved while the same Venue remains selected. A switch or pin tap strips `accept` and `src`, so acceptance never leaks to another Venue. |
| `src` | Either an acceptance source (`near`, `map-search`, `tonight`, `pal`) when `accept=1` is present, or a Tonight vertical token (`whats-on-quiz`, `whats-on-sport`, `whats-on-deal`, `whats-on-music`) read independently | `lib/mapAcceptance.ts` (acceptance source), `components/PubMap.tsx` (Tonight deep link) | With a verified accepted arrival, names where acceptance happened. On its own, opens the Tonight lane pre-filtered to that kind, London only. | Acceptance path: must match the stored PlanningIntent and `PLANNING_INTENT_SOURCES`. Tonight path: a value outside the four vertical tokens opens no forced lane. | Preserved with the verified same-Venue arrival. The Tonight lane can also be dismissed per value (`dismissedTonightSrc`). |
| `at` | `<lat>,<lng>`, 4 decimal places | `lib/mapSelectionHistory.ts` | Carries a UK base pub's rounded coordinates alongside `sel`, so a shared or reloaded link knows which shard cell to stream and where to centre the camera. | Malformed input (wrong part count, non-finite numbers, or out-of-range lat/lng) is ignored; the hint is treated as absent. | Preserved as an owned passthrough param. Cleared whenever the selection changes to a non-base pub, so a stale hint never survives a switch. |
| `place` | A UK place name | `app/map/page.tsx`, `lib/ukPlaceSearch.ts` | Resolves an uncovered UK town arrival against the place index, server-side. | Validated by `isPublishableUkPlaceName`. An unresolvable or unpublishable name yields no place arrival. | Preserved as an owned passthrough param on later crawl-state rewrites. Resolved once, server-side, at page load; not re-read by the client after mount. |
| `lat` | Number | `app/map/page.tsx`, `lib/ukPlaceSearch.ts` | Latitude for a `place` arrival. | Parsed with `Number()`. A non-finite value means no place arrival. | Same as `place`. |
| `lng` | Number | `app/map/page.tsx`, `lib/ukPlaceSearch.ts` | Longitude for a `place` arrival. | Parsed with `Number()`. A non-finite value means no place arrival. | Same as `place`. |
| `uk` | `1` | `lib/ukNationalBrowse.ts`, `app/map/page.tsx` | Explicit UK national browse. See [Browse the UK](../README.md#features) for map behaviour. Softens priced-city chrome. | Only exact `1` counts. Combined with a valid `place` arrival, place wins. | Preserved as an owned passthrough param on crawl-state rewrites. |
| `mapNotice` | `unknown` or `lookup-failed` | `lib/mapSelectionNotice.ts` (parameter and unknown notice), `lib/pubMap.ts` (decoding), `components/PubMap.tsx`, `components/map/useCrawlUrl.ts` | Carries a map-owned venue-selection notice, such as the unmatched-venue fallback from a Pal card. It never selects a venue. | Other values are ignored. | Consumed into the transient notice and removed with `history.replaceState` after the notice mounts; carried through crawl-state rewrites until then. |
| `city` (route segment, not a query parameter) | An enabled city id | `lib/cities.ts`, `proxy.ts`, `app/map/[city]/page.tsx` | Selects which city's map loads. | `parseCityId` lower-cases and trims the segment. Unknown or disabled cities return HTTP 404, including router prefetches. The proxy rejects them before rendering starts. | Not applicable. This is the route path itself, not a value the client rewrites. |

## Read-only server metadata reads

`app/map/page.tsx` and `app/map/[city]/page.tsx` also read `band`, `crawl`,
and `pubs` a second time, server-side, purely to build page metadata and the
Open Graph share image. `lib/cityShare.ts` resolves the stop count from the
link or the curated route, including fixed walks. This is a read, not a second source of truth: the
client-side decode in `lib/crawlUrl.ts` still owns the live map state.
