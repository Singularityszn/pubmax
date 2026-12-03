# City menu-price coverage

Observed on 2 December 2026. This batch retains 11 reviewed source observations from The Gate in Glasgow. The pub already had prices. No new venue gained a price and no new drink gained a price.

## Coverage before and after

Only Listed prices count. Estimates are excluded. The [bundle reference](../../public/data/uk_prices/README.md#the-rules-that-keep-it-honest) defines drink-serving keys. These counts describe bundle keys, not distinct displayed drinks or complete physical menus.

| City | OSM pubs | Stated websites | Priced venues before | Priced venues after | Bundle drink-serving keys before | Bundle drink-serving keys after | Bundle keys per priced venue before | Bundle keys per priced venue after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| manchester | 543 | 152 | 27 | 27 | 27 | 27 | 1.00 | 1.00 |
| bristol | 269 | 93 | 20 | 20 | 62 | 62 | 3.10 | 3.10 |
| edinburgh | 316 | 168 | 40 | 40 | 86 | 86 | 2.15 | 2.15 |
| birmingham | 297 | 94 | 19 | 19 | 34 | 34 | 1.79 | 1.79 |
| leeds | 289 | 85 | 16 | 16 | 17 | 17 | 1.06 | 1.06 |
| glasgow | 294 | 94 | 20 | 20 | 76 | 76 | 3.80 | 3.80 |

Five cities use `lib/cityBounds.mjs`. Edinburgh uses latitude 55.9 to 56.0 and longitude -3.35 to -3.05. The city CLI does not include Edinburgh.

## Retained observations

| Venue | Observations | Categories |
| --- | ---: | --- |
| The Gate, 251 Gallowgate, Glasgow | 11 | Alcohol-free, cocktails, soft drinks |

Every retained row keeps its source URL and collection timestamp. Its printed name, category and amount passed a contiguous source-quote check and direct review. No serving measure is inferred. Retained rows have no serving field where the menu states none.

The [generated manifest](../../public/data/uk_prices/manifest.json) records the bundle totals. All 11 retained observations refresh existing bundle keys with a newer date at the same price. The bundle stays at 48,835 rows. This adds no new drinks and does not change pint coverage.

The existing recorder retains the source captures and accepted rows:

- [The Gate official menu](https://thegateglasgow.com) retains 11 observations. [Recorded evidence](../../data/uk_prices/later_publications/2026-12-02-thegateglasgow-com.json).

The Gate menu states no measure for Drygate Gladeye IPA, Drygate Kelvin Pilsner and Guinness. Their older rows have no serving field and can set the pint figure. A reading with `servingSize: "unknown"` cannot set it, and it keeps a separate bundle key. So these three readings, at unchanged prices, stay excluded. The older rows keep their pint eligibility.

The seven reviewed gins from [The Griffin official drinks list](https://thegriffinglasgow.co.uk/s/Griffin-drinks-list-Nov2551.pdf) already have observations with ABV values in their names. Their name variants without ABV are excluded. The original observations and [recorded evidence](../../data/uk_prices/later_publications/2026-11-13-thegriffinglasgow-co-uk-s-griffin-drinks-list-nov2551-pdf.json) remain unchanged.

## Collection and exclusions

The document CLI checked 279 candidate hosts across Manchester, Bristol, Birmingham, Leeds and Glasgow. It read 728 pages. Outcomes were 3 priced candidates, 2 robots-disallowed, 25 robots-unreadable, 51 unreachable, 78 with no menu found and 120 with no stated price. A priced candidate is not an approved row.

A bounded Edinburgh read used existing policy, robots, terms and identity readers for 124 single-pub official sites. Outcomes were 3 priced candidates, 37 unreadable, 43 with no price, 29 without confirmed identity, 2 terms refusals and 10 partial reads. Its 32 candidate observations remain unpublished.

Of 103 document candidates, 76 failed review and 16 duplicate existing observations. The duplicates include seven gin names without their ABV values and three unknown-measure beer readings. All 92 remain excluded. All 21 Eagle & Ball candidates failed review. Exclusions include two-pint steins, generic Price or measure labels, ingredients used as names, damaged PDF labels, incorrect categories and unresolved wine servings. Failed contiguous quotes, including Lost Orchards Cider and Sauvignon Blanc (Esp.), remain excluded. The full-menu reconstruction was not retried.

This batch does not establish complete menus, every pub or every drink. The remaining UK sites, JavaScript menus, external menu assets, unreadable sources and omitted servings remain incomplete. Provider keys became available after collection. This batch used no paid API call, application build or production database write.
