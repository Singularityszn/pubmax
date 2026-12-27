# ADR 0010: Community price trust model

## Status

Accepted

## Context

Signed-in users submit community prices for drinks at pubs. The map uses these
prices to colour pins, rank list rows, and fill cheapest-price buckets. A
submission needs a trust policy before it can move the map.

One risk drives this policy: one bad actor could submit false prices and
repaint pubs across the whole map.

The policy must also protect a separate promise: a submission always appears
on the pub's own price sheet, dated, from the moment a user submits it. The
sheet is not gated. Only the MAP is gated.

## Decision

**Corroboration threshold.** A community price needs two independent
submitters before it can drive the map. The constant
`COMMUNITY_PRICE_CORROBORATION_THRESHOLD` (`lib/communityPrice.ts`) sets this
value to 2. `isCorroborated` reads a price's stored `corroborations` count
against this threshold. The count is derived at read time. The store never
stores it and never accepts it from a client.

**No max age.** A price does not age out (captain, 5 December 2026). A
report's date only orders reports, so the newest corroborated report is the
map's figure. A missing, invalid or future date ranks a report last and never
hides it.

**The `drivesMap` gate.** One function decides whether a price may move the
map: `drivesMap` (`lib/communityPrice.ts`). It returns true only when a
price is corroborated. Every map
surface that reads community prices calls this one gate. The price sheet
does not call it, because the sheet's promise is different: it shows every
submission, dated, and explains its standing next to it.

**Visibility versus authority.** These are two separate questions, and the
policy answers them apart.

- VISIBILITY: the pub's own price sheet shows a submission immediately.
  This is ungated. A first pint report also marks its pin with a
  provisional badge. `provisionalCommunityPriceVenueIds`
  (`components/map/communityPriceSignals.ts`) computes this badge set. It
  is ungated too: a set of venue IDs, never a `VenueSignal`.
- AUTHORITY: pin colour, list rows, and cheapest-price buckets require the
  `drivesMap` gate to pass. `mergeCommunityPriceSignals`
  (`components/map/communityPriceSignals.ts`) is the one function that
  merges a corroborated price into the map's `VenueSignal` data.
  It calls `drivesMap` before it merges anything.

A UK base-layer pin can earn the same provisional mark through its own read
path. Community reports do not give it a price band, a cheapest price, a pin
label. A public, dated pint counts in the Pint Index regardless of confirmation. Listed prices follow the
[base-pub price-read contract](../rules/lib-prices-trust-and-drinks.md#base-pub-price-reads).

The type `CommunityPriceMapReach` (`lib/communityPrice.ts`) names a
surface's exact promise about a price: `"paint"`, `"mark"`, or `"page"`. No
surface may describe its promise as a plain boolean.

**Hide, never delete.** A reader flags a wrong price with
`POST /api/price-submit { action: "report" }`. Reporting never auto-hides a
row. Only a moderator can hide a row, through
`app/api/admin/community-prices` (`GET` lists rows for review; `POST` takes
action `"hide"` or `"restore"`). Hiding never deletes the underlying row.

One filter enforces this everywhere: `freshestPerCategory`
(`lib/communityPriceStore.ts`). When a row is hidden, this filter drops it
from the price sheet, the corroboration count, and the map candidate pool,
all at once. Restoring a row reverses all three together.

**No-alcohol prices.** `lib/drinks.ts` owns the closed drink taxonomy. Every
new category needs a matching database migration, because the taxonomy is
mirrored by database CHECK constraints. Soft-drink and alcohol-free reports
pass through the same corroboration gate as beer. They never gain
pint authority. `lib/mapExperienceLens.ts` keeps every non-pint category's
`MapLensPrice` out of `VenueSignal`, out of cheapest-pint buckets, and out
of the Pint Index.

An explicit selected-drink lens may still use a trusted, corroborated
category price to colour and label a pin, and to build a cheapest-drink
view for that category. A missing category price stays unknown. It never
defaults to a pint figure.

`SUBMITTABLE_DRINK_CATEGORIES` (`lib/communityPrice.ts`) lists every
category a user may log, including `other`. `MAP_LENS_DRINK_CATEGORIES`
(`lib/drinks.ts`) is the narrower list a user may set as a map lens. It
drops `other`, because a pin cannot label a price "£6 Other".

## Consequences

- One compromised or careless account cannot repaint the map alone. Every
  map-facing price needs a second, independent submitter.
- A corroborated price holds the map until a newer corroborated report
  replaces it.
- The pub's own price sheet stays complete and honest. It shows every
  submission, corroborated or not.
- A first-time contributor still sees their pin change (the provisional
  mark), even before a second submitter agrees. This keeps the
  contribution loop alive without granting the first report map authority.
- A lone, uncorroborated report never colours a pin, ranks a list row, or
  enters a cheapest-price bucket. A user comparing prices sees only
  trusted figures.
- A wrongly hidden row needs a moderator to restore it. Hiding is not
  self-service and is not reversible by the reporter.
- No-alcohol and soft-drink prices never leak into pint-priced surfaces,
  even once fully corroborated. A user reading a pint price on a pin is
  never quietly reading a soft-drink price instead.

## Amendment, 1 November 2026: a typed price without a bill (captain decision 9)

**Status:** Accepted. Captain decision 9 in
`docs/plans/LAUNCH_PLAN_2026-11-01.md`, which closes decision 3 of
[`docs/plans/LAUNCH_REVIEW_2026-10-30.md`](https://github.com/Singularityszn/pubmax/blob/ba58ab74eeb1dc70d7f1005e42e3133c86a4ba61/docs/plans/LAUNCH_REVIEW_2026-10-30.md) (week-one complaint 4: "Why do I
need a photo of my receipt?").

**What changed.** Since 7 September 2026 the Pint Drop door refused a price
without a photo of the bill. Now a verified, signed-in drinker can send a
typed price with no bill. The price saves. The pub's own sheet shows it as
"Logged by @handle, not checked", with its date. Its Pint Drop lane does not
colour the pin until a second, independent drinker agrees with it. The later amendment below covers the paired community
price exception.

**The standing.** This amendment introduced server-owned price evidence through migration `0218`.
The [bill check rule](../rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price)
owns the current evidence meanings and the requirements for a bill to earn `receipt`.
It supersedes attachment-only evidence from this amendment.

**What an unchecked price may do alone.** It shows on the pub's sheet. It
does not itself mark the pin, paint a band, enter a cheapest-price
bucket or claim, or count as a receipt. The Pint Index includes public, dated pints at every trust level.
The trust reading (`lib/pintTrust.ts`) calls it `unchecked`. The pin paint
table gives it nothing. The figure on the sheet sits on the neutral plaque,
because colour means the price band and never trust.

**What makes it count.** The corroboration threshold above does not change.
An unchecked price still carries the drinker's authority key, so it counts as
one independent drinker. A second drinker's agreeing report, with or without a
bill, is the second key `corroboratedPriceDrop` counts, and the confirmation
producer (`lib/pintDropConfirmation.ts`) mints over the pair. Then the pin
paints, exactly as for any corroborated pair. One account that types the same
price twice is still one drinker.

**What did not change.** The verified-actor gate, the daily price cap and the
rate limits apply to an unchecked price exactly as before. Nothing about who
may post a price changed.
The one-tap community price door (`POST /api/price-submit`) accepts a price
without a bill. Its paired Pint Drop retains unchecked evidence. The Round
diary can also save a drink line without a bill.

**Rollout.** The [unchecked-price rule](../rules/lib-prices-trust-and-drinks.md#a-typed-price-without-a-bill-is-unchecked)
owns the current refusal when migration `0218` is missing, including prices submitted with a bill.

## Amendment, 2 December 2026: one account pint at an estimate-only pub

**Status:** Accepted by the captain.

**What changed.** At a pub that has only an estimate, the newest
pint report from a signed-in account now paints the pin alone, even without a
bill. A paired Pint Drop without a bill remains unchecked, not receipt-verified.
Everywhere else the corroboration threshold above still holds. `mapPintOf`
(`lib/communityPrice.ts`) replaces the bare `drivesMap` call in the merge.
The [community price policy](../rules/lib-prices-trust-and-drinks.md#what-a-community-price-is-allowed-to-move-is-a-policy-not-an-implementation-deta)
owns the current rule.

## Amendment, 25 December 2026: a price the pub sends and we approve

**Status:** Accepted by the captain.

**What changed.** A verified pub sends a price and a moderator approves it.
The pub's cheapest pint then drives the map alone. The review replaces the
second submitter. `savePubPint` (`lib/savePubPint.server.ts`) saves the pint
as the pub's own report, under the actor `pub:<venue id>`.

- The pub's price for a drink replaces our listed price for that drink. The
  pin shows the cheapest pint left. If the pub raises our cheapest pint, the
  next cheapest listed pint takes the pin.
- A listing we read later does not replace the pub's price. The pub changes it
  by sending a new one.
- Two drinkers who agree on a newer price take the pin back. An older pair,
  or a lone newer drinker, does not. The pub never counts as one of the two.
- Declining an approved price restores the figure that stood before it.
- A half, a bottle, wine or a soft drink never sets the pint. It shows on the
  pub's menu only.
- The pub's report is never worded as a drinker's log.

Payment has no part in this. A pub on any plan, or none, gets the same map
treatment for an approved price.

## Alternatives Considered

**Auto-trust single reports.** Rejected. A single submission from one
account could set a pub's map price. One bad actor, or one careless
account, could then repaint every pub in London with false figures. This
risk is exactly the F1 finding this policy closes.

**A stricter corroboration threshold (3 or more).** Rejected. A higher
threshold creates a cold-start problem. Few pubs would ever collect enough
independent submitters to reach the bar, so the map would stay empty of
community prices for most pubs, most of the time. Two independent
submitters is the smallest number that is not "one stranger's word", and
it keeps the feature usable from day one.
