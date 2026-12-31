# UK price bundle

Every UK drink price this tree holds, in one file, each row saying what it is
worth. Built by `npm run build:uk-price-bundle`. The JSON here is generated;
this README is hand-written and survives rebuilds.

```
manifest.json   # { version, generatedAt, rowsPath, counts, notes[] }
rows.json       # the rows themselves, sorted by venue, drink, then lane
listed_coverage.json # compact coffee and alcohol-free coverage for loaded map pubs
```

## File format

Version 1 of `rows.json` stores an array of objects. Version 2 stores each distinct
value once per field. The manifest identifies the file version. Both formats use
the same price fields and sort order.

The version 2 object has four fields.

| Field | Meaning |
| --- | --- |
| `version` | The number `2`. |
| `layouts` | Each layout lists the field names for one row shape, in order. |
| `values` | Each field name maps to its own array of distinct JSON values. |
| `rows` | The first integer selects a layout. Each subsequent integer selects a value for the corresponding field. All indices start at zero. |

A missing field stays absent. An explicit `null` has its own dictionary entry.
For example, if layout 0 contains `["venueId", "priceGbp"]`, the row `[0, 7, 3]`
uses `values.venueId[7]` and `values.priceGbp[3]`.

Use `parseUkPriceBundleRows` in `lib/ukPriceBundle.ts` for application reads.
Use `expandUkPriceBundleRows` in `lib/ukPriceBundleStorage.ts` to audit the
stored fields before validation. The audit hashes the original bytes of
`rows.json`. A malformed dictionary reference invalidates the file.

## What a row is

```
{
  "venueId":    "venue-uk-w68394027",   // or a curated venue id where one owns the pub
  "name":       "The Witch Ball",
  "category":   "beer",                  // a lib/drinks.ts category
  "priceGbp":   5.4,
  "lane":       "site-harvest",          // who produced it
  "standing":   "listed",                // what it is worth, per lib/priceTier.ts
  "sourceUrl":  "https://…/drinks",      // the page it was published at
  "publisher":  "thewitchball.co.uk",
  "observedAt": "2026-09-04T10:06:14.812Z",
  "drinkLabel": "Coke Zero",             // optional: printed name (max 80 chars)
  "drinkSubtype": "soft-drink-coke-zero" // optional: lib/drinkSubtypes.ts id when the label classifies
}
```

`drinkLabel` and `drinkSubtype` are stamped at bundle-build time from each lane's
printed drink name (`scripts/build_uk_price_bundle.mjs` via `lib/bundleDrinkFields.ts`).
The label normaliser trims whitespace and removes trailing hyphens, en dashes and em dashes before the 80-character limit.
When a lane only states a category, both fields stay absent. `drinkSubtype` is
never guessed without a label that classifies.

`lat`, `lng` and `londonBorough` are optional and come together. Only a listed
`venue-uk-` row with a `drinkSubtype` carries them, stamped from the ledger
row's own point, and only when that point lies in a London borough. A base pub
has no curated record to place it, so this is how a London subtype view (the
Lucia 🐐 lens on `/soft-drinks-and-water`) can rank it beside curated pubs. The
builder never places a curated row, and never places a pub outside London.

Each estimate has a `basis` and a `sampleSize`. The file omits either field
when it is null on a listed price. The parser restores each omitted value as
`null` and also reads the older explicit nulls.

`servingSize` is optional source-stated serving text on listed rows, carried
through from the producing lane. An absent field means unknown size. `Btl`
records a bottle label without inventing its volume. The builder and runtime
parser apply `isValidUkPriceBundleRow` in `lib/ukPriceBundle.ts` to this field.

`priceColumn` identifies separate printed amounts when a menu states no measure.
It is optional and must be a positive safe integer on a listed row with
`servingSize: "unknown"`. It identifies the printed column without implying a volume.

`lib/ukPriceBundle.ts` owns the shape, the parser and the one rule about who may
read what. `scripts/validate-data.mjs` refuses the file over a row with no
observation day, a published row with no source URL, an estimate with no
basis and sample behind it, a `drinkLabel` over 80 characters, or a
`drinkSubtype` outside the closed vocabulary for its category.

## The four lanes

| lane | standing | produced by |
| --- | --- | --- |
| `site-harvest` | `listed` | the [UK price harvest lanes](../../../docs/UK_PRICE_HARVEST.md), and the region scrape packs listed in `REGION_HARVEST_FILES` in `scripts/build_uk_price_bundle.mjs` (`data/uk_prices/london_scrape.jsonl`) |
| `drink-price-update` | `listed` | the reviewed publish in `public/data/drink_price_updates` |
| `listing-site` | `listed` | `npm run build:guinndex-prices` into `data/uk_prices/guinndex.json`, `npm run build:pubwatch-prices` into `data/uk_prices/pubwatch.json`, and `npm run build:cheapestpint-prices` into `data/uk_prices/cheapestpint.json` |
| `estimate` | `estimate` | Existing baselines and the sampled UK model in `scripts/lib/ukEstimateModel.mjs` |

The `listing-site` lane holds third-party listed prices. From Guinndex it uses the newest dated record that supports the headline Guinness price for a matched pub.
The Pint Prices import uses individual public pub pages. Each receipt keeps
the page URL, row number, digest, read time and the earliest matching date.
A later read of an unchanged July quote keeps its July date. The original
July archive stays separate. A leaderboard position gives no serving size.
The importer uses named beer prices to fill gaps. An extra beer at a priced
venue carries `menuOnly: true` and cannot replace the recorded pint or
contribute to comparisons or estimates.

Spooners and the Guinness Index use the same Wetherspoon outlet numbers.
Each source pack keeps the source URL, receipt hash, check time, matched
venue and original branch observation time. Each branch's `prices` array
alternates a zero-based product index with an integer amount in pence.
The product table preserves the printed name and portion when the display
fields differ.

A Spooners beer menu starts a full reading. A later check of one beer,
such as a Guinness Index price, updates that beer. Other beers from the menu
remain comparable at their own dates. The next full menu replaces that
reading. The rule for an older listing below still applies.

UniPints and WhoozGot supply individual drink prices matched to the venue and its location. Each source file retains the printed age and the time of the page read. The observation day is the conservative end of the reported age range. If the same venue and age span two collection days, the earlier bound applies to the group. A newer operator menu keeps priority.
PubWatch UK supplies dated pint and wine prices from individual venue pages. The page must identify the pub by its OSM reference.
The supplement in `data/uk_prices/pubwatch_menu_wines.json` keeps the printed serving for each wine. If the listing omits the size, the menu omits it too. Glasses that pass the existing PubWatch checks keep their usual eligibility. The builder marks the other wine listings with `menuOnly: true`. These appear on the venue menu. Price comparisons and estimates exclude them.
From Cheapest Pint it uses each pint price that the pub page prints with its own age, dated at the oldest day that age can mean. Its pub is matched by point, name and postcode district.
Its `observedAt` dates that record, not the collection run. A listing row is dropped when it predates a price of the same drink category from the venue's curated pint, a listed site-harvest row, or a listed drink-price-update row.
It is also dropped when it was read on or before the day a `price_superseded` marker says the pub's operator left.
The builder headers ([Guinndex](../../../scripts/build_guinndex_prices.mjs), [PubWatch UK](../../../scripts/build_pubwatch_prices.mjs), [Cheapest Pint](../../../scripts/build_cheapestpint_prices.mjs)) own the collection and cache-only commands.
The `guinndex-uk`, `pubwatch-uk` and `cheapestpint-uk` registry rows in `lib/harvest/sourceRegistry.ts` own permission and cache limits.

## The rules that keep it honest

**An estimate is in the file and may never be painted as a fact.** A coverage
answer that omits the modelled figures is not a coverage answer, so they are
here. `authoritativeBundleRows` is what an authority lane reads, and it hands
back only what `standingCarriesAuthority` admits, so pin colour, the
cheapest-pint buckets, the price bands and the Pint Index cannot take one.
The [sampled UK estimate rules](../../../docs/rules/lib-prices-trust-and-drinks.md#sampled-uk-estimates)
own the model's basis order, sample eligibility and display conditions.

**The narrower governance table binds.** A row whose source host is refused on
permission by `lib/harvest/sourcePolicy.ts` is dropped and counted, whatever
`data/price_sources.json` says about it. `REFUSED_ESTATE_HOSTS` in
`lib/harvest/sourceRegistry.ts` names the brand hosts that stay refused.

**A page that names another branch is not this pub's price.** A site-harvest
row whose source URL names a branch the pub never states about itself
(`pageNamesAnotherBranch` in `lib/harvest/ukPriceCrawl.ts`) is dropped and
counted in `manifest.json`. The builder matches the page against the row's own
pub name, and against the name, locality, address and own website the OSM
snapshot states for that pub. The row stays in
`data/uk_prices/site_harvest.jsonl` for audit, and
`data/uk_prices/site_harvest_reconciliation.json` lists it under
`bundleWithdrawals` with the bundle counts after it. The first cases, found on
1 Nov 2026: The Botanist Gas Street Basin priced off the chain's Barnsley page,
and Simmons in Camden priced off the Shoreditch page.

**A demo fixture is not a price.** `isDemoDrinkProvenance` spots one and it is
never carried into a dataset that claims to say what a pint costs.

**Quarantined claims stay in the source ledger.**
`isCategoryQuarantined` in `lib/ukPriceBundle.ts` owns the exclusions for listed
site-harvest rows. It rejects labels that start with a decimal point followed
by a digit, a legacy price-splitting signature.
`CATEGORY_QUARANTINE` holds additional reviewed exclusions for category contradictions,
missing full-pint evidence, truncated prices, superseded menu quotes and prices the
menu states only as an add-on to another drink, matched by source URL, printed
item, category and price. An entry with `observedAt` also requires that exact
timestamp and `servingSize`, including an absent serving field.
This restriction lets a later observation or a different serving publish.
The builder counts exclusions in `manifest.json`.
Bundle readers also refuse those claims in older files.
The observations remain in `data/uk_prices/site_harvest.jsonl` for audit.
Quarantine neither reclassifies a drink nor supplies a fresh observation.
Current coverage and exclusion counts come from the generated manifest.

The [harvest guide](../../../docs/UK_PRICE_HARVEST.md#what-counts-as-a-price)
owns the reader's category and serving-evidence rules and their limits.
`data/uk_prices/site_harvest_reconciliation.json` records the Sydney Arms
publication under `postReconciliationPublication`, alongside the original
reconciliation. It identifies the existing capture, its observation time, the
superseded row and the resulting ledger and bundle. Reprocessing that capture
does not make its observation time newer. Subsequent additions are recorded in
`laterPublications`, preserving the original reconciliation and Sydney ledger
prefix. Each entry identifies its source evidence file and hash, source URL,
observation time, added rows, and resulting ledger hashes and bundle counts.

`manifest.json` reports the full lane total in `counts.byLane["site-harvest"]`.
The reconciliation field `siteHarvestRows` counts only bundle rows outside
the region packs. The audit matches a whole menu read by `sourceUrl` and
`observedAt`. If a pack adds one drink from a previously recorded menu read,
the audit excludes every row from that read. This can reduce
`siteHarvestRows` even when the bundle retains all earlier prices.
Compare the decoded rows to check which prices changed.

The Thirsty Bear's retained evidence is in
[`accepted-prices.json`](../../../data/enrichment/firecrawl/london/accepted-prices.json).
The 2026-10-17 London named-soft-drink re-read has one evidence file per source
URL in [`data/uk_prices/later_publications/`](../../../data/uk_prices/later_publications/),
named by date and URL. Each file names the `harvest:uk-prices` command that read
the page and holds the soft-drink rows whose ledger key was new. It also lists
the rows withheld under a reviewed withdrawal reason.
The Roof East file also quotes the page lines it priced (`pageText`); its
host joined the lane as a curated London venue's own stated website.
The curated-website sweep files (Delicio, Harry's Bar, Tapelia, The Northcote,
Tattoo Bar) also list `notSelected` rows: a label that names no drink, or a
mixer flavour from a mixer list, which were not published.
The `-beer-wine` files and the Bunch of Grapes, Curtains Up and Frederick's
files hold the same sweep's beer and wine rows; a beer the page lists as a
bottle, can or alcohol-free serve is left out so it cannot read as the pub's
draught price.
Regression coverage lives in
`__tests__/siteHarvestReconciliation.test.ts`.

**One row per pub, category, printed drink name, serving, price column and lane.**
Names and servings are trimmed and case-normalised for the collect key.
Different explicit servings, an absent serving and `"unknown"` stay distinct.
For an otherwise eligible UK beer without a printed measure, the app assumes a pint.
This applies to both missing and `"unknown"` servings. These readings can set the pint
figure within the ordinary price band. The menu marks the pint as assumed.
The venue and map readers use `runtimeBundlePricesForCategory`. It checks
the original price and package before it resolves the default. The lower-level
`bundlePricesForCategory` does not resolve an `"unknown"` measure. Estimates
use that stricter reading, so an assumed price need not enter the area sample.
An explicit half, a packaged drink, a menu-only price or a separate price column
cannot use this default. A published price below £2 needs full-pint evidence.
The two unmeasured forms still have separate collection keys.
Unmeasured amounts with different `priceColumn` values also stay distinct.
For each key, the newest observation at or before the
[build time](../../../docs/UK_PRICE_HARVEST.md) wins. Later observations
rank last. If two observations have the same rank, the higher price wins.
`ukPriceBundleCollectKey` and `bundleRowSupersedes` in `lib/ukPriceBundle.ts`
own this ordering, shared with the site-harvest ledger.
Before keying or publication, `normalizeSiteHarvestLedgerRow` in
`lib/siteHarvestLedgerCore.ts` reclassifies recognised cider labels recorded as
beer to `other`. It checks the drink after a mixed beer and cider heading, and
leaves other categories unchanged. The source ledger remains unchanged.
The bundle builder applies the same category correction to drink-price updates.
The normaliser also splits a trailing wine measure from a legacy name
when no serving field exists. "Merlot 175ml" and "Merlot" with `175ml` therefore
share a key; this does not change the observation date.
It first drops a leading Markdown heading mark (`#` to `######`) from a name.
That fixes the 284 Greene King rows from the 2026-09-21 rendered read, written
before the reader treated Markdown as layout. "## Margarita" publishes as
"Margarita". The ledger lines stay as written, because the reconciliation's
fingerprints cover them.

The crawl's own findings, including everything it read and found nothing on,
are in `data/uk_prices/harvest_report.json` and
`data/uk_prices/rendered_report.json`. The rows the crawl accepted are published
to `data/uk_prices/site_harvest.jsonl`, so the bundle rebuilds from the tree.

## London restaurant drinks

The regional ledger `data/uk_prices/london_restaurant_menus_2026_12.jsonl`
matches operator lists to the separate London restaurant layer. These listings
carry `menuOnly` and `restaurantSection`. They can include `restaurantTerms` for
service charges, payment restrictions or opening hours. A long restaurant wine
name can use 120 characters to preserve the producer and vintage. Other labels
keep the 80-character limit.

Prices stay in the UK bundle. The map pack has no drink prices. An open sheet
requests one menu page through `/api/venue/[id]/drinks` with the shared public
price limit. Each response covers at most 20 choices. A search covers the
selected restaurant only. These rows set no pin, estimate or ranking.
The observation timestamp records the day the menu was read. An unstated
wine size does not imply a glass or a bottle.

## Map listing coverage

`listed_coverage.json` is generated by the same bundle builder. Each row holds
`venueId`, `category` and `observedAt`. It includes one eligible Listed row per
pub and category for coffee and alcohol-free drinks. It never includes estimates.
The browser intersects the rows with loaded pub identities and checks their age.
The newest source-read date in that loaded category does not establish freshness
for every listing or drinker confirmation. Price copy follows the
[voice rule](../../../docs/VOICE.md#the-mission-said-plainly).

`namedBundleMenuUpdates` in `lib/venuePriceUpdates.ts` checks named, unexpired Listed
observations with a source URL and publisher. This index uses coffee and alcohol-free rows.
It restricts coffee names and rejects ambiguous headings, fragments and
unsupported large-pack labels. Explicit ABV uses the existing low-no
classification in `lib/drinks.ts`. These display restrictions do not reverify
historical source pages.

The venue-menu reader adds eligible `site-harvest` rows to `priceUpdates` on
`GET /api/venue/[id]`. Publisher-update rows already arrive through their own
pack. The adapter preserves printed names, source dates and recorded serving
sizes. Where a reviewed operator menu gives several amounts without naming
the sizes, retain the order of the printed amounts in `priceColumn`. Set
`servingSize` to `"unknown"` and `menuOnly` to `true`. The venue shows each
amount with its position and labels the size as unstated. It groups those
amounts by drink after the ordinary prices. A column cannot supply a pint.
For older operator menus without that flag, the map accepts a sequence of
two or more prices numbered from one with no gaps or repetitions. They must
share a venue, drink, category, publisher, URL and reading time. The menu
keeps each size unstated. If the first amount repeats an earlier unsized
quote from the same page, show the amount once and keep its rating ID.
The shared comparison adapter excludes all numbered columns.
An unavailable bundle makes this read return `null`. A successful read
with no matching rows returns `{ drink: [], food: [] }`.
