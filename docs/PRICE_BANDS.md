# Price bands

Captain's law (5 September 2026, "I already told you"): RED means expensive,
YELLOW means affordable and average, GREEN means cheap. A price wears its band
and no other colour. How far to trust a figure (confirmed, listed, estimated,
logged once, aged) is said in a word, a badge or a pin shape, never in a tone.

`lib/priceBand.ts` is the one module. Every surface that prints a price asks
it for the band and paints through the `.priceBand-cheap`,
`.priceBand-average` and `.priceBand-expensive` class family in
`app/globals.css`. No surface restates a threshold or a hue.

## The rule

Sort every curated pub pint price a city holds, cheapest first. The cheapest
third is `cheap`, the middle third is `average`, the dearest third is
`expensive`. The two thresholds are the prices at the first and second
tercile of that list (nearest rank, nothing interpolated), so each one is a
price a real pub charges. A price sitting exactly on a threshold belongs to
the lower band.

Terciles were chosen over a median plus a margin because they need no
invented margin. "Average" is honestly the middle third of what we hold, and
each band holds the same number of pubs.

## Current thresholds

`npm run build:price-bands` derives the thresholds from enabled city packs.
The generated [threshold table](../public/data/price_bands/thresholds.json)
owns current thresholds and sample sizes. `__tests__/priceBand.test.ts`
recomputes that table from the committed packs on the table's `asOf` day to
detect drift.

A listing that has expired on the `asOf` day does not contribute, because the
map never bands it. So a rebuild on a later day can drop a city under the floor.

Only pub-kind rows contribute to the sample. Recorded legacy bars keep their
pint display meaning under the [venue price contract](rules/lib-venues-areas-listings-and-nights.md#a-venue-kind-is-a-closed-list-with-one-owner-and-a-non-pub-kind-is-present-but-n),
but do not contribute to pub thresholds.

## The area is the city, not the borough

A per-borough rule was measured and rejected. The upper tercile in the City of
London is £6.50 and in Westminster it is £6.50, so the very pint the captain
called expensive would have read "average" on its own doorstep, and a Soho
£6.50 would have read cheap against Soho alone. A drinker's wallet does not
reset at a borough line. The measured borough terciles on 5 September 2026:

| Borough | Priced pubs | First tercile | Second tercile |
| --- | --- | --- | --- |
| Westminster | 133 | £6.15 | £6.50 |
| Islington | 74 | £5.60 | £6.20 |
| Camden | 68 | £5.90 | £6.45 |
| Lambeth | 60 | £5.50 | £6.00 |
| Southwark | 58 | £5.40 | £6.20 |
| City of London | 57 | £6.05 | £6.50 |
| Tower Hamlets | 54 | £5.00 | £5.90 |
| Wandsworth | 52 | £5.50 | £6.05 |
| Hammersmith and Fulham | 34 | £5.40 | £6.20 |
| Kensington and Chelsea | 31 | £6.10 | £6.40 |
| Hackney | 29 | £5.30 | £5.90 |
| Ealing | 26 | £4.70 | £5.55 |
| Barnet | 23 | £4.70 | £5.00 |

Twenty more boroughs hold between 4 and 22 priced pubs each, under the sample
floor below.

## One place has one set of limits

Two pubs in one street with the same price have the same colour. The pin, the
key, the pub sheet, the lists and the search all read this rule from
`lib/priceBand.ts`.

- A curated pub reads the city that its id names. Every curated pub stands
  inside the map box of its own city.
- A pub of the UK layer (`venue-uk-...`) names no city. `priceBandAreaForVenue`
  reads its place: the city whose map box in `lib/cityBounds.mjs` holds the
  pub, or the whole dataset outside every box.
- The map's key reads the middle of the view with `priceBandAreaAt`, by the
  same boxes. It names the bands of both layers.
- A surface that holds only the id of a UK layer pub shows its price without a
  colour. A colour from the wrong limits would disagree with the pub's own pin.

### At the edge of a city

The box is a hard line. A pub just outside it reads the whole dataset, and a
pub just inside it reads the city. So near the edge two pubs with one price can
have two colours. The rows of the key have one set of limits at a time: the side
that holds the middle of the view. When the view crosses the edge, a line below
the rows gives the limits of the other side (`priceBandAreasInView`). A view with
more than two other sets says so, and gives no figures.

## A city under the sample floor

`MIN_PRICE_BAND_SAMPLE` sets the minimum sample for a city's own terciles.
A city below that minimum reads the whole dataset's thresholds.
`priceBandBasisFor(area).basis` identifies the comparison as `city` or `all`.
The fallback note names "priced pubs across every city we hold".
The [generated threshold table](../public/data/price_bands/thresholds.json)
owns the sample sizes and the cities with their own thresholds.
A city cut against its own pints reads "priced pubs" in its note, the same
words London uses.
`__tests__/priceBand.test.ts` names the qualifying cities and requires a copy
review when another city qualifies.

## What is banded

The band is a PINT band. It is asked of pint figures alone: the venue index's
cheapest pint, a listed or modelled beer price, a beer lens price.
A wine, a cocktail, a course or a bar's anchor price is not measured
against pint terciles and stays in neutral ink.

For feed and Bar Tab serving eligibility, see the [serving rules](rules/lib-prices-trust-and-drinks.md#a-price-is-about-a-measure-and-a-half-is-held-out-rather-than-scaled-in).

A band is never authority. Which figure a surface may paint at all is still
that surface's own law: corroboration or a minted confirmation for a pin,
`priceStandingFor` for a standing, `venuePriceLane` for the sheet. The band
only says what colour a figure that may be painted is painted.

## Tokens

`--price-band-cheap`, `--price-band-average` and `--price-band-expensive` are
the hues (`--pint`, `--amber`, `--brick`) and paint a fill: a pin, a dot, a
plaque tint. `--price-band-cheap-ink`, `--price-band-average-ink` and
`--price-band-expensive-ink` are the same hues deepened to read as text at
4.5:1 or better on the page and the raised card, in light and in dark
(`app/theme.css` tunes the dark mixes).

The price plaque (`.price-plaque`, `PriceBadge`) is neutral until a band
paints it. Its old brass tint read as the yellow band on prices nobody had
banded.

## Rebuilding

```
npm run build:price-bands
```

Run it after priced city packs change. `__tests__/priceBand.test.ts`
recomputes the table from the packs on disk and fails when the committed file
drifts.

## Pins

`__tests__/priceBand.test.ts` (the rule, the table, the basis),
`__tests__/boroughPriceEvidence.test.tsx` (rendered borough pint bands and
neutral non-pint prices), `e2e/price-colour-law.spec.ts`
(the landing card, the venue sheet and the near-you rail at 390).
