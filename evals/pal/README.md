# Pal evals

Graded regression suite for the shared Night OS Ask tool registry via `runAsk`
(map Ask keyless path and the keyless `/api/pub-pal/chat` fallback).
[Pub Pal setup](../../docs/PUB_PAL_SETUP.md) owns provider selection for typed chat and voice.
This harness does not send HTTP requests to `/api/pub-pal/chat`.

## What a right answer means here

The hidden answer key combines hand-maintained routing constraints (`expectedTools`, `anyTools`, `answerIncludes`) and geographic venue sequences with data-derived expectations from committed data. Except for the geographic references below, `topVenueId`, `topPrice`, `minCards` and `expectEmpty` use venue, price and What's On data at the pinned `now`, or at a case's own `askedAt` when its data covers another evening. The resolver lives in `answerKeyResolver.ts` and never calls `runAsk` or `runAskTool`. Graders score the live Pal response against that key for recall, invented venues, price accuracy, and tool routing.

Bank and Hampstead have hand-maintained `venueIds` in distance order for all four cards.
The reference coordinates come from `data/tfl_station_zones.json` and `public/data/venues_slim.json`.
Bank station is at 51.513347, -0.089. Hampstead station is at 51.556542, -0.178015.
The approximate distances below use 111.2 km per latitude degree and 69.3 km per longitude degree.

| Case | Venue | Latitude | Longitude | Approximate direct distance |
| --- | --- | --- | --- | --- |
| Bank | 1 Lombard Street | 51.5131 | -0.0889625 | 28 m |
| Bank | Forge | 51.5132004 | -0.0871776 | 127 m |
| Bank | Goodman City | 51.5144 | -0.0906784 | 165 m |
| Bank | The Vintry | 51.5117 | -0.0886321 | 185 m |
| Hampstead | The Flask | 51.5567 | -0.177226 | 57 m |
| Hampstead | Holly Bush | 51.557879 | -0.17936 | 175 m |
| Hampstead | The Duke of Hamilton | 51.558793 | -0.177554 | 252 m |
| Hampstead | Old White Bear | 51.5587 | -0.1756 | 293 m |

The resolver reads the first reference venue's price without recomputing geographic eligibility or order.
The grader rejects any different venue sequence, including distant replacements and swaps after the first card.
Data changes require a fresh coordinate review before these references change.

The key also encodes the current keyless Ask regression baseline at the pinned instant: when Pal behaviour intentionally changes, regenerate the key in the same commit. Known Pal gaps live in `FOLLOW_UPS.md`; update the key and `FOLLOW_UPS.md` together when a gap is fixed or re-baselined.

Every non-empty card `venueId` must exist in `public/data/venues_slim.json`.
The invented-venue check skips cards without a venue ID, including late-food cards.
Directory pint prices must match the slim index within tolerance.

A directory card with a price fails when its venue has no recorded price. A null price remains valid.
These baseline checks score structured cards. The fail-closed subsets below also check answer text, hours and heritage.

`__tests__/palFailClosedPrices.test.ts` adds twelve single-venue price asks from
`fail-closed-prices.json`: ten unknown prices and two known prices with named
sources. The test checks these references against the committed venue dataset
before it runs the real keyless `runAsk` path. Global network access fails the test.

The `priceAnswer` expectation checks prices in the answer and card text as well
as structured card prices. Unknown prices require a complete absence statement
about the requested price. When `estimateGbp` is supplied, an unknown price may
quote that fare-zone figure within the configured tolerance. Each monetary claim
needs its own `Estimate` prefix, optionally followed by a colon.
Structured card prices must remain null. Known prices require the recorded
value and publisher on the same card.
Replay tests insert invented prices, remove sources, and omit the known value.
Run this subset with `npx vitest run __tests__/palFailClosedPrices.test.ts`.

These are bounded code checks for single-venue pint-price questions. They detect
numeric pound and pence amounts, including bare decimals. They do not grade
spelled-out amounts or every possible refusal wording. They do not cover
the hosted Pub Pal agent or the Night Architect MCP tools.

`__tests__/palFailClosedHours.test.ts` tests the `hoursAnswer: { value: null }`
expectation. It requires a complete statement about missing hours. It rejects
numeric clock times, noon, midnight, 24-hour claims, and common open/closed claims
in the answer or card notes. These wording checks are bounded patterns. They do
not cover spelled-out times or every possible refusal or opening-status phrase.

Both absence checks accept bounded refusal forms for their own topic.
An optional venue name must match the referenced venue's indexed name or alias.
The grader does not trust card titles as names. A venue suffix cannot consume
extra predicates such as "remain unknown" or "have changed".
`__tests__/palEvalGrade.test.ts` covers these shared absence forms and false positives.

The hours suite checks named-pub matching, source selection and refusal behaviour
through `runAsk`. [ADR 0014](../../docs/adr/0014-night-os-ask-agent.md) owns the
routing and evidence rules.

The hours dataset in `fail-closed-hours.json` contains twelve real-venue asks.
Ten venues have no hours in the current dataset. Lion & Unicorn has recorded
website hours. The Crosse Keys has copied Google Places hours with a checked
date. The test checks each reference against the actual venue records before
it runs `runAsk` without network access. See
[Places preparation](../../docs/rules/lib-venues-areas-listings-and-nights.md#google-places-venue-content)
for the shared build and test setup.

The known `hoursAnswer` expectation requires every recorded weekday and time in
the answer. The matching venue card must carry those hours and their named
source and date. Website evidence also requires its URL. Extra numeric times
and common opening-status claims fail.
Replay tests alter a time, change a weekday, remove a day, and replace a source.
The code checks require the current schedule format. They do not judge equivalent
free-form wording or spelled-out times.

The grader detects unsupported `24:00` claims in answers and card notes.
It accepts `24:00` when the reference schedule records it.
Run the hours subset with `npx vitest run __tests__/palFailClosedHours.test.ts`.
The [Pub Pal feature guide](../../README.md#features) owns user-facing support and limits.

`__tests__/palFailClosedHeritage.test.ts` adds twelve real-venue heritage asks
from `fail-closed-heritage.json`. Ten venues have no recorded heritage. The Argyll
Arms and The Clachan have facts with named sources and source URLs. The test
checks each reference against the current local heritage reader and venue index.

This subset calls `runAskTool("venue_heritage")` with the canonical venue ID and the original question.
The Miller's Well case expects clarification because its name matches distinct venue records without a canonical alias.
`__tests__/askHeritageQuestion.test.ts` covers typed-question routing through `runAsk` and checks model arguments against the question's subjects.
The [feature guide](../../README.md#features) owns the user-facing heritage behaviour.

The `heritageAnswer` expectation rejects extra prose in answers and card notes.
Unknown heritage requires one of four explicit absence statements and no source.
Known heritage requires the recorded facts, their named sources and exact URLs.
The card containing the facts must also contain matching provenance. Replay tests
add dates, people and listing grades, change a fact, and remove or replace sources.

These code checks accept a bounded set of answer forms. They do not judge
paraphrases. A future wording judge must not replace the fact and source checks.
All three subsets run in the normal offline test lane. The hosted assistant adapters and an opt-in live run
of these subsets remain unfinished. `eval:pal:live` does not run them.
Run the heritage subset with `npx vitest run __tests__/palFailClosedHeritage.test.ts`.

Memory has its own suite: [`memory/`](memory/README.md) grades what Pub Pal
remembers about the person it is talking to (`npm run eval:pal:memory`).

## Layout

- `cases.public.json` — queries the harness may run (no expected answers).
- `answer-key.json` — hidden expectations read only by graders (never sent to a model).
- `answerKeyResolver.ts` — hand-maintained routing constraints (`PAL_EVAL_ROUTING`, which overwrite `expectedTools` on regenerate) and the independent data resolver for generated key fields.
- `scoreboard/` — output from `npm run eval:pal:live` (git-ignored).

## Commands

- `npm run eval:pal` — deterministic gate (`skipModel: true`), fast enough for CI via vitest. CityMCP is the offline stub in `offlineFetch.ts`, `TYPESAFE_API_KEY` is cleared for the run, and every case runs at the `now` pinned in `answer-key.json` (an evening the bundled What's On fixtures cover).
- `__tests__/askModelLoopMock.test.ts` (part of `npm run test`) — the keyed tool loop without a key or a bill. A local [aimock](https://github.com/CopilotKit/aimock) server answers the Claude Messages wire from `__tests__/fixtures/aimock/ask-model-loop.json`, the test hands `runAsk` an Anthropic SDK client pointed at it, and `runAsk` runs the real tool handlers at this suite's pinned `now`. It pins the allowlist, the three-round and three-calls-a-round caps, and the deterministic fallback on a missed deadline. The fixtures are hand-written in aimock's file format, not recorded tapes, so they prove the loop's contract and not a model's choices.
- `npm run eval:pal:live` — requires `ANTHROPIC_API_KEY` (refuses to run without it); exercises the optional Claude tool loop on `runAsk` (map Ask parity), not the ElevenLabs Pal agent. Only the Claude API goes to the network; every other source stays on the offline stub. Cost comes from the token counts and the rates in `captureUsage.ts`, and a model with no recorded rate fails the run. Adds a `model_ran` check per case that fails when the model made no tool call, and writes `scoreboard/latest.json` and `latest.md`.

Accepted late-food questions bypass the model loop under [ADR 0014](../../docs/adr/0014-night-os-ask-agent.md).
The live suite therefore fails `model_ran` for `food-midnight-covent`, even when its recorded answer is correct.

Regenerate data-derived fields after venue, price, What's On, or routing changes:

`npm run regenerate:pal-answer-key`

The pinned `now` is data: it must be an evening the bundled What's On fixtures cover. After a What's On refresh, move `now` in `answer-key.json` to an evening the new fixtures cover, then regenerate. The script refuses to turn a case that expected cards into empty and names the cases.
