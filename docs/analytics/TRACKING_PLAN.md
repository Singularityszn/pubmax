# PUBMAXX tracking plan

Owner: captain. Source of truth for the event names and props: `lib/analyticsEvents.ts`.
This file says what each event ANSWERS. It never restates a prop list the registry
already owns.

Issue: [#1361](https://github.com/Singularityszn/pubmax/issues/1361).

## Pub demand and offers

A curated pub open can carry the pub’s London borough and its default catalogue pin band.
These describe the destination and its relative price. They do not measure the visitor’s location,
the exact price on screen, or a visit. Other places keep their open count without a borough.
Use one of `pub_viewed` and `venue_sheet_opened` per measure. They describe the same selection.

The [private pub ranking](pub-demand.sql) counts saves and Plan owners separately.
It omits small groups and stays outside PostHog.

A timed or weekly link that matches the selected pub tags the existing open.
Shared links also count. Discover deal card taps use the existing lane event. Additional offer events default to off.
Set `NEXT_PUBLIC_OFFER_ANALYTICS=1` at build time only after checking usage and spend limits.
A populated list entering the viewport counts once per type per mount. Tonight records map,
source and calendar taps. Compare visitor-days within each type. A tap proves neither a
calendar save nor redemption. Never report an absent exposure denominator as zero conversion.

## Pub comparisons

### Public street round

`street_round_interaction` records one `roundAction`. It omits the path,
referrer, pub, prices, order, selected option and any share identifier.
The usual analytics switch, Do Not Track and bot filters apply.

| Action | What happened |
|---|---|
| `visible` | At least 1% of the section entered the viewport in a visible tab. Count once per mount. Without a viewport observer this count is unavailable. |
| `pub`, `directions`, `compare` | The reader tapped a pub, directions or the comparison tool. |
| `pick` | The reader selected a pub on this device. Changing the selection counts again. Clearing it does not. |
| `requested` | The reader asked to share the standard comparison. |
| `native_returned`, `copied` | The share sheet returned successfully or the clipboard accepted the message. Neither confirms delivery. |
| `cancelled`, `failed` | The share attempt stopped or the available methods failed. |

The same pub link can also trigger `guide_pub_clicked`. Do not add the two
events together. A selection does not confirm a group decision or attendance.

### Personal comparison

These events use the shared off switch and carry no custom properties.
They exclude venue IDs, orders, meeting points, conversation IDs and poll answers.

| Event | Meaning |
|---|---|
| `pub_comparison_viewed` | The comparison form mounted. |
| `pub_comparison_ready` | One submitted order returned complete comparable totals at two or more pubs. |
| `pub_comparison_guest_result_viewed` | A signed-out viewer saw a displayed result with complete totals at two or more pubs. It fires once for each displayed result, including results produced by another comparison action. |
| `pub_comparison_incomplete` | The answer returned fewer than two complete totals. This is not a successful price comparison. |
| `pub_comparison_map_requested` | The person tapped a pub map link. This does not prove map arrival. |
| `pub_comparison_share_requested` | The person requested the share sheet or clipboard. This does not prove delivery. |
| `pub_comparison_links_copied` | The clipboard accepted the public pub links. |
| `pub_comparison_poll_requested` | The person explicitly submitted the reviewed poll to a selected conversation. |
| `pub_comparison_poll_sent` | The existing authenticated message endpoint acknowledged that submission. This does not prove a recipient read it. |
| `plan_shortlist_guest_previewed` | A signed-out viewer opened the vote preview while at least two pubs had complete totals. Closing and reopening is a new preview. |
| `plan_shortlist_auth_requested` | A signed-out viewer selected Sign in from the vote host gate. This is separate from choosing a provider on the sign-in page. |

Use existing plan creation, invitation and engagement events for later outcomes.
Do not infer recipient engagement from a share-sheet close or a copied link.
Search Console and Bing reports remain separate measurements. Missing access is
unknown, not zero. Experimental AI answers are observations, not ranking positions.

Tile 7 estimates same-day progress from an eligible comparison to poll
publication. It uses the daily cookieless identifier. People on the same
network with the same browser can share one identifier. A network change
or a new day can split one visit. Do not join identifiers across days.

The intermediate steps record a vote preview, a sign-in request, a provider
start, a recent verification and a handle claim. `user_signed_up` uses a
five-minute window around `confirmed_at`. The events cannot establish the
number of new accounts. Tile 7b counts share actions, invite opens, changed
votes and confirmations separately. These events cannot establish delivery,
the number of people or attendance.

The `price_submit_*` events carry a closed `source`: `pub` for the quick pub
price form and `food_place` for a food-place price. The pub price loop filters
`source = 'pub'`.
The separate `pint_drop_price_submitted` event fires once after a successful
Pint Drop save returns a positive stored price. The chart does not add
`night_moment_saved`, because it also records note-only Moments.

## 1. How an event reaches PostHog

Two reader transports, one consent gate, plus server telemetry that no reader is behind.

| Transport | Carries | Path |
|---|---|---|
| Named product events | The closed registry in `lib/analyticsEvents.ts` | `trackEvent()` (`lib/analytics.ts`) to `POST /api/events`, re-validated there, then `lib/posthogServer.ts` to the EU capture endpoint |
| Browser SDK events | The allowed browser events in [PostHog browser SDK features](POSTHOG_SAMPLING.md) | `posthog-js` (`lib/posthogClient.ts`) through the first-party `/ingest` proxy (`app/ingest/[...path]/route.ts`) |
| Server telemetry | `$ai_generation` per direct model call, redacted server `$exception` | `capturePosthogServerEvent` (`lib/posthogServer.ts`) under a fixed server `distinct_id` with no person profile, so it is never a reader and never enters a reader rate |

Both visitor transports attach `entry_domain` to existing events. The two UK hosts redirect to the same path on
`pubmaxxing.com` with `pm_entry=uk`. This label leaves campaign tags and the actual `$host` separate.
The browser reads the document's navigation URL, so a route change keeps the label. A new document starts again.
An unlabelled canonical URL counts as `pubmaxxing.com`. An unknown or repeated label supplies no value.
A copied link can carry the label. A cached redirect can omit it. Treat the split as an estimate.
Historical events have no value. Filter them out of domain comparisons.

Four facts that decide how every query below is written.

1. **One off switch gates all visitor transports.** Collection is on by default.
   The switch on `/privacy` and account settings, earlier No thanks, and Do Not
   Track stop new collection. Already collected batches can finish sending.
   No account is needed to turn it off.
2. **Identity is a daily estimate.** Both transports send the cookieless sentinel,
   `$cookieless_mode: true`, original user agent and site host. The proxy forwards
   the trusted visitor address. The relay sends it as `$ip` with a fresh timestamp.
   No browser session ID or persistent visitor identity is sent. Same-day funnels
   can use `distinct_id`. Never join identities across days or to accounts.
3. **A named event's page is `path`, and `$pathname` repeats it.** Both hold the
   product-event surface from `lib/analyticsSurface.ts`, which is narrower than the
   pageview vocabulary a browser SDK event's `$pathname` uses (`lib/analyticsPath.ts`).
   Invite pages omit their token-bearing path before the named event leaves the browser.
   An unrecognised page sends `path: null` and no `$pathname`. A query that mixes
   the two transports must not expect the two vocabularies to match.
4. **No account identity ever joins the analytics id.** ADR 0009. A query that needs
   a person is the wrong query.
5. **Every event names its lane and its build.** Both transports stamp `environment`
   (`production`, `preview`, `development`, `internal-test`), `release` (the short
   commit) and `schema_version`, from `lib/analyticsAttribution.mjs`. A product figure
   filters `properties.environment = 'production'`, never `$host`: a named event is
   sent from the server and carries the original site host for hashing. A row with no `schema_version` is
   version 1 and is unattributed, so it may not be read as production.

A relayed event or an early page exit can start a session before the browser
SDK loads. Both send `$referring_domain` from the same safe URL as `$referrer`.
External links keep only their origin. Missing or invalid referrers set neither field.

The station directory uses `/stations`. Station, borough, area and city
guides use a page template. Their drink pages add `/drink/[brand]` to
that template. Named crawls use `/routes/[slug]`. These page views keep
the route shape and omit the actual place, drink and route names.

The `guide_pub_clicked` event counts a tap on a pub page link or a map link
that selects a venue. Borough, station, city, occasion, area, drink, landmark
and historic guides, named crawls and the pub directory use this event.
It carries no properties. Map browsing, price logging, pub page arrivals
and automatic sheet opens do not count. Directory menu links use
`pub_menu_clicked` separately.

The `pub_plan_clicked` event counts a tap on **Plan a night** on a pub page and
on **Plan a night** on an area, borough or station guide. The page path tells them apart.

The `pub_meet_clicked` event counts a tap on **Meet here tonight** on a pub page. It counts
every tap, including one that goes to sign-in and one that the listed hours refuse. It carries no
properties. Compare it with `pub_plan_clicked` on pub pages. A link that left from that sheet is
`content_shared` with `surface = 'meet_here'`. The sheet also sends `plan_invite_link_copied` or
`plan_invite_sent`, as every invite sheet does.

Pub pages count five link actions separately. Each event has no custom properties.

- `pub_price_list_clicked` counts a tap on **Drink prices** or **Pint prices**. Scrolling to a list or opening a shared fragment does not count.
- `pub_menu_clicked` counts a tap on the pub's external menu. The directory and map also use this event.
- `pub_cheaper_clicked` counts a tap on the **Cheaper nearby** line under the map button.
- `pub_guide_clicked` counts a tap on the borough guide link under the map button.
- `pub_map_clicked` counts a tap on the map link. Check the next `$pageview` on `/map` and `venue_sheet_opened` for arrival.

On curated and UK base pub pages, the inline script handles early taps without
`entryDomain` or `referrer`. The server supplies `platform`. After hydration,
`BookingClickAnalytics` supplies the tracking callback to the same listener.

The acquisition funnel has these live emitters: map open is `$pageview` on
`/map` from `PosthogPageviews`, pub open is `venue_sheet_opened` from
`useVenueSheetOpened`, sign-in start is `sign_in_initiated` from the sign-in
controls, and account creation is `user_signed_up` from `AuthProvider` after
its new-account check. No account ID is attached to these events.

What each NUMBER means, and what it is divided by, lives in
`docs/analytics/METRICS.md`: the north star and every supporting measure with its own
denominator rule. This file stays the map of the EVENTS.

## 2. The release metric: first meaningful action within 60 seconds

Captain's release metric, 4 September 2026.

**Landing.** `discovery_viewed` with `surface = 'landing'`. Its only emitter is
`components/landing/LandingPage.tsx`, once per landing mount. It rides the same
transport as the actions below, which is why it is the denominator instead of the
`$pageview` on `/`. A landing whose SDK never loaded still counts on both sides.

**First meaningful action.** The earliest `landing_cta_clicked` or `price_submitted`
by the same `distinct_id` after that landing. Those two are the captain's set: the
front door's own tap, and the price receipt the whole product is built around.

**The metric.** The share of landings whose first meaningful action arrives 60
seconds or less after the landing.

### 2.1 The exact query (authoritative)

HogQL. Run it through `POST /api/projects/:project_id/query/` with
`{"query": {"kind": "HogQLQuery", "query": "<the SQL below>"}}`.

```sql
WITH landings AS (
    SELECT distinct_id, timestamp AS landed_at
    FROM events
    WHERE event = 'discovery_viewed'
      AND properties.surface = 'landing'
      AND timestamp >= now() - INTERVAL 7 DAY
),
actions AS (
    SELECT distinct_id, timestamp AS acted_at
    FROM events
    WHERE event IN ('landing_cta_clicked', 'price_submitted')
      AND timestamp >= now() - INTERVAL 7 DAY
),
paired AS (
    SELECT
        landings.distinct_id AS distinct_id,
        landings.landed_at AS landed_at,
        min(if(actions.acted_at > landings.landed_at,
               dateDiff('second', landings.landed_at, actions.acted_at),
               NULL)) AS first_action_seconds
    FROM landings
    LEFT JOIN actions ON actions.distinct_id = landings.distinct_id
    GROUP BY landings.distinct_id, landings.landed_at
)
SELECT
    count() AS landings,
    countIf(first_action_seconds <= 60) AS acted_within_60s,
    round(100.0 * countIf(first_action_seconds <= 60) / count(), 1) AS rate_pct,
    median(first_action_seconds) AS median_seconds_to_first_action
FROM paired
```

Three properties of that query, stated so nobody has to rediscover them.

- **`first_action_seconds` is null when no action followed.** `min` ignores nulls, and
  `countIf(null <= 60)` is false, so a landing with no action counts in the
  denominator and not in the numerator. That is the intended reading.
- **A repeat landing gets its own row.** Each landing is paired with the earliest
  action after ITSELF. A visitor who lands twice contributes two landings.
- **Seven days is the release window.** Change `INTERVAL 7 DAY` in both CTEs together,
  or the join loses actions the landings still expect.

### 2.2 The same metric as a dashboard funnel

The HogQL above is the number to quote. The funnel tile is for reading the shape.

A PostHog funnel step is one event, so step 2 needs an **action** that matches both
event names. Create it once:

```bash
curl -sS -X POST "$POSTHOG_HOST/api/projects/$PROJECT_ID/actions/" \
  -H "Authorization: Bearer $POSTHOG_PERSONAL_API_KEY" \
  -H "content-type: application/json" \
  -d '{"name":"First meaningful action",
       "description":"Landing CTA tap or a logged price. docs/analytics/TRACKING_PLAN.md 2.",
       "steps":[{"event":"landing_cta_clicked"},{"event":"price_submitted"}]}'
```

The funnel is then `discovery_viewed` (`surface = landing`) to that action, with the
conversion window set to **60 seconds**. `docs/analytics/weekly-dashboard.json` carries
it as tile 2 and names the action by the id the call above returns.

## 3. The weekly view

`docs/analytics/weekly-dashboard.json` defines the dashboard. Tiles 2 and 7 each have a companion view.

| # | Tile | Reads |
|---|---|---|
| 1 | Weekly visitor-days | Sum of daily unique estimates, never weekly unique people |
| 2 | First action within 60 seconds | The HogQL in 2.1, plus the funnel in 2.2 |
| 3 | Landing to Map to venue sheet | `discovery_viewed` (landing), `$pageview` (`/map`), `venue_sheet_opened` |
| 4 | Price contributions and corroboration | Pub price submissions, Pint Drop prices, corroboration and refusals. Food-place prices and note-only Moments are excluded. |
| 5 | Top routes by LCP | `$web_vitals`, p75 of `$web_vitals_LCP_value`, broken down by `$pathname` |
| 6 | The four loop moments (5.10) | `late_food_viewed` / `late_food_added`, `briefing_viewed` / `briefing_opened`, `voice_started`, `recap_viewed` |
| 7 | Guest comparison to published vote | Same-day progression from a complete comparison through sign-in, a recent verification and a handle claim to publication |
| 7b | Poll use outcomes | Separate counts for poll publication, share actions, invite opens, changed votes and confirmations |
| 8 | Search and answer referrals | First recorded pageview, a pub page or map sheet, Plan creation and a later invite share. See [the sample and separate citation check](METRICS.md#35-search-and-answer-referrals). |

The dashboard does not join tile 7b events across devices or report them as
unique people. Every series in tiles 4, 7, 7b and 8 requires
`properties.environment = 'production'` and `properties.schema_version = 3`.

Three limits apply to this table.

- **Tile 3 crosses both transports.** Its middle step is a browser SDK `$pageview`,
  because no named event marks arriving on the Map. A visitor whose SDK is blocked
  drops out at step 2 while still reaching step 3. Read step 1 to step 3 as the
  reliable pair, and step 2 as the shape of the walk between them.
- **Tile 6 reads as pairs, not as totals.** Each series is one half of a ratio
  (5.10). A rise in `late_food_viewed` with a flat `late_food_added` is the
  finding; either line alone says nothing, because both move with how many
  nights reached their last stop at all.
- **Tile 4 counts price submissions, not unique underlying prices.** It shows
  quick pub prices and Pint Drop prices as separate series. A Pint Drop retry
  does not count twice. Corroboration is a status for a quick pub price already
  counted in its submission series, so do not add those series together.
  `night_moment_saved` is not a price series, because it also records notes
  without a price.
- **Tile 4 does not say "confirmed".** A `PintDropConfirmation` is minted on the
  server (`lib/pintDropConfirm.server.ts`), by a second reporter or by a moderator.
  Neither has a consenting browser we may speak for, so it may not become a PostHog
  event under ADR 0009. `price_submit_outcome` with `outcome = 'trusted'` is the
  nearest honest signal: the submitter's own tap corroborated the figure, so the map
  may paint it. The durable confirmation count stays where it already lives, in
  `GET /api/freshness` (`communityPrices.corroboratedCategories`). The Pint Index includes every source.

### 3.1 Creating the dashboard

The Vercel project `chengdu` (team `pubmax69`) holds
`NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST` and nothing else.
That token is a write-only ingest key. It cannot create a dashboard.

So the dashboard ships as JSON, and the captain runs these calls once with a
**personal API key** (PostHog, Settings, Personal API keys, scopes `dashboard:write`,
`insight:write`, `action:write`, `project:read`).

```bash
export POSTHOG_HOST=https://eu.posthog.com
export POSTHOG_PERSONAL_API_KEY=phx_...        # never commit this
# 1. Find the project id.
curl -sS "$POSTHOG_HOST/api/projects/" \
  -H "Authorization: Bearer $POSTHOG_PERSONAL_API_KEY"
export PROJECT_ID=...
# 2. Create the action from 2.2 and keep the id it returns.
# 3. Create the dashboard.
curl -sS -X POST "$POSTHOG_HOST/api/projects/$PROJECT_ID/dashboards/" \
  -H "Authorization: Bearer $POSTHOG_PERSONAL_API_KEY" \
  -H "content-type: application/json" \
  -d '{"name":"PUBMAXX weekly","description":"docs/analytics/TRACKING_PLAN.md"}'
export DASHBOARD_ID=...
# 4. Create each tile. One call per entry in the JSON file's "insights" array.
python3 - <<'PY'
import json, os, urllib.request
spec = json.load(open("docs/analytics/weekly-dashboard.json"))
host, project = os.environ["POSTHOG_HOST"], os.environ["PROJECT_ID"]
key, dashboard = os.environ["POSTHOG_PERSONAL_API_KEY"], int(os.environ["DASHBOARD_ID"])
for insight in spec["insights"]:
    body = json.dumps({**insight, "dashboards": [dashboard]}).encode()
    request = urllib.request.Request(
        f"{host}/api/projects/{project}/insights/", data=body, method="POST",
        headers={"Authorization": f"Bearer {key}", "content-type": "application/json"})
    print(insight["name"], urllib.request.urlopen(request).status)
PY
```

Tile 2's funnel carries `"__action_id_placeholder"`. Replace it with the id from
step 2 before running step 4.

## 4. Who acts

Read the dashboard once a week. Each number has one owner and one action.

| Number | Healthy | When it is not | Owner acts |
|---|---|---|---|
| First action within 60 seconds | Rising week on week | Falls two weeks running | Captain: the front door is asking for the wrong first tap. Re-cut the landing primary action (`LANDING_PRIMARY_HREF`, `components/landing/LandingPage.tsx`) and re-read the tile the week after. |
| Landing to venue sheet (tile 3, step 1 to step 3) | Rising | Falls while tile 2 holds | Map owner: the tap lands and the walk to a pub dies. Read `map_search_no_results` and the Map surface trail before touching the landing. |
| Quick pub prices per week | Rising | Flat while venue sheets rise | Price owner: drinkers reach pubs and do not log. Compare `price_submit_viewed` and `price_submitted` with `source = 'pub'`, then read `price_submit_failed` by reason. |
| Full Pint Drop prices per week | Rising | Note-only Moments rise while price saves stay flat | Price owner: readers share notes without adding prices. Read `pint_drop_price_submitted` alone. |
| `price_submit_outcome` trusted share | Rising | Flat or falling while quick pub submissions rise | Price owner: prices land and never corroborate, so the map stays grey. Point price evidence missions at the pubs holding one voice. |
| `price_submit_failed` where `reason = 'rejected'` and `source = 'pub'` | Near zero | Any sustained rise | Engineer on call: `/api/price-submit` is refusing real drinkers. Read the route logs the same day. |
| Search and answer referrals to invite shares | Rising share of referred visitor-days | More arrivals reach fewer pubs or Plans | The captain checks the entry page, pub link and Plan handoff in that order. |
| Weekly active visitors | Rising | Falls while tile 2 holds | Captain: the product converts and nobody arrives. This is an acquisition finding, never a product one. |
| LCP p75 per route | Under the route's ceiling in `perf/route-budgets.json` | Any route over its ceiling | Engineer on call: open the route budget, not the dashboard. `docs/PERFORMANCE_BUDGETS.md` owns the remedy. |
| `late_food_added` against `late_food_viewed` | Rising share | Falls while `late_food_viewed` rises | Captain: the night asks for food and the shortlist is not worth taking. Read `late_food_added` by `confidence` before widening the evidence lane. |
| `briefing_opened` against pushes sent | Rising | Near zero while briefs are sent | Captain: the brief is delivered and nobody opens it. It is a copy and timing question, never a bug in the surface. |
| `contribution_gate` where `step = 'sign_in_required'` | Low against `price_submit_viewed` | Rising share | Captain: the identity door is the cost of a price. It is a product decision, not a bug. |

None of these numbers may be read as a person. There is no account identity in the
analytics rail, so no row above names a drinker, and none of them may be turned into
one by joining anything to `distinct_id`.

## 5. The event catalogue

Every name in `lib/analyticsEvents.ts`. The registry owns the props and their closed
vocabularies. The column here is the question the event exists to answer.

### 5.1 Acquisition and arrival

| Event | Answers |
|---|---|
| `discovery_viewed` | How many landings happened, and at what time of day. The release metric's denominator. |
| `landing_cta_clicked` | Which front door a visitor took. |
| `poster_landing` | Which poster or beer mat brought a visit with analytics enabled to `/near`, by minted code when present. A visit does not prove installation. |
| `poster_shared` | A poster or card was shared out of a surface. |
| `pint_index_viewed` | A page view on the live Index or a dated edition. No persistent first/repeat marker. |
| `pint_index_area_opened` | The arrival tapped through to an area. |
| `pint_index_map_reached` | The Map really loaded from that tap, so an abandoned navigation cannot inflate reach. |
| `add_link_viewed` | A share link at the table was opened. |
| `add_link_signup_started` | That link sent somebody to make an account. |
| `add_link_added` | The follow landed. |
| `creator_list_viewed` | A public creator list reached a reader. |
| `creator_list_map_opened` | That list handed the reader to the Map. |
| `creator_list_plan_started` | That list started a plan. |
| `creator_list_followed` | That list earned a follow. |

### 5.2 Map, venues and prices

| Event | Answers |
|---|---|
| `pub_save_requested` | Someone chose a pub bookmark or a list, or needed an account to save a pub for a night. Removals do not count. |
| `pub_save_sign_in_required` | The browser kept the choice and offered sign-in. |
| `pub_save_resumed` | The authenticated account returned to the chosen pub with a matching save request. |
| `pub_save_confirmed` | The account confirmed the pub is on the chosen list. Includes an existing bookmark and a private save resumed after sign-in. |
| `pub_save_failed` | The browser could not keep the choice or confirm the account save. A retry can still succeed. |
| `venue_sheet_opened` | A pub sheet opened on the Map, and on which pub layer. Step 3 of the release funnel. |
| `map_pin_plan_shown` | A selected pin offered Plan a night on the phone map. Opening the full pub sheet is optional. |
| `map_pin_plan_selected` | The visitor chose Plan a night on that card and the map saved the selection. This does not confirm that Plan opened. |
| `pub_viewed` | The same pub sheet read under the product-journey name, with its layer. Never summed with `venue_sheet_opened`. |
| `map_search_no_results` | A search found nothing. |
| `map_search_jump` | A search result moved the camera. |
| `map_area_switched` | The reader changed city. |
| `badge_tap` | A tonight badge on a pin was tapped. |
| `lane_card_tap` | A card in the tonight lane was tapped. |
| `lane_to_plan` | That lane handed a venue to the planner. |
| `whats_on_filter` | A what's-on filter was used. |
| `event_chip_view` | A tonight chip was shown on a venue. |
| `booking_click` | A visitor followed a booking link. In the [table notice](../../README.md#venue-sheet-actions) and the table request sign-in dialog, only the direct booking link counts. The website fallback does not count. See [pub daily counts](METRICS.md#pub-daily-counts) for the separate **Went to book** total. |
| `table_request_sent` | Did a completed table request reach the pub, or need the reader to contact it directly, and did the request start in Pal or the venue sheet? Counts completed requests with analytics enabled, not bookings, seated groups or revenue. |
| `price_submit_viewed` | The pub sheet mounted, even if its price form stayed closed. This is the original contribution denominator. |
| `price_submit_opened` | The first visible price entry step on a mounted pub panel. Separate the editor, automatic mission and sign-in gate. A view alone cannot prove intent. |
| `price_submitted` | A pub or food-place price landed, separated by its closed `source` value. |
| `pint_drop_price_opened` | The price step in the full Pint Drop composer became visible. Count separately from the quick form. |
| `pub_price_saved_on_phone` | A signed-out person logged a price and it is only on their own device. It is not a submission. Do not add it to price counts. |
| `pub_price_posted_after_sign_in` | A price saved on the device went through the signed-in route. It fires beside `price_submitted` or `pint_drop_price_submitted`, once per saved price. |
| `pub_price_sign_in_started` | Someone taps Sign in on their saved price. |
| `pub_price_selected` | The first valid price edit in a quick pub price form. |
| `pub_price_attempted` | The quick form passes validation, confirmation and the contribution gate and calls submit. |
| `pint_drop_price_selected` | The first positive price edit in the Pint Drop form. Prefills do not count. |
| `pint_drop_price_sign_in_clicked` | A guest chooses to sign in from the Pint Drop form with a positive price. |
| `pint_drop_price_restored` | A signed-in reader recovers the priced draft through the matching one-use handoff. |
| `pint_drop_price_attempted` | A Pint Drop with a positive price reaches its first send. An in-place retry does not count again. |
| `pint_drop_price_submitted` | A full Pint Drop saved a positive price. A note-only Moment does not emit it. |
| `price_submit_outcome` | What a pub price turned out to be worth: trusted, still one voice, or kept on the page. |
| `price_submit_failed` | Why a pub or food-place price did not land, separated by source. |
| `price_impact_opened` | A credited submitter opened their own impact. |
| `contribution_gate` | Where identity added friction, and which step. On a pub, `sign_in_required` fires when a saved price offers sign-in, after the person has logged it. It can fire again when the pub opens again, so count people. |
| `mission_viewed` | A ranked price mission was shown. |
| `mission_opened` | It was opened. |
| `mission_dismissed` | It was skipped. |
| `mission_submitted` | It was answered, and with what outcome. |
| `mission_newly_trusted` | That answer made a price trusted. |
| `mission_impact_opened` | The mission's impact was read. |
| `occupancy_reported` | A crowd reading was given. |
| `occupancy_read` | A crowd reading was shown, and how fresh it was. |
| `check_in_created` | Somebody said they were there. |
| `wanted_created` | A place was saved to try, and whether a source link came with it. |
| `wanted_fulfilled` | The saver reached that place. |
| `wanted_promoted` | A saved place joined the curated layer. |

### 5.3 Near and Desk

| Event | Answers |
|---|---|
| `near_answer_ready` | An answer was served, from which locality basis, and how many results. |
| `near_venue_opened` | A result was opened, and how far down the list. |
| `near_mode_switched` | Pint or Desk. |
| `desk_answer_served` | Desk answered, and whether the answer was thin. |

### 5.4 Planning and the crew night

| Event | Answers |
|---|---|
| `plan_generated` | A route came back, and whether the planner was a guest or signed in. |
| `plan_step` | Which step did the composer reach? Count `generate` and `manual` as deliberate actions. Keep automatic `handoff_generate` separate. `generation_blocked`, `anchor_conflict`, `no_matches` and `generation_failed` distinguish local refusal, an incompatible starting pub, an empty result and a failed request. |
| `plan_step` at save | Count `save` once per submit and `save_resumed` separately on return. Compare with `plan_sign_in_shown`, inline `sign_in_closed` or `sign_in_failed`, validation `save_blocked`, `save_failed` and `plan_saved`. Failure can follow creation if the details could not be saved. A missing return is inconclusive. |
| `plan_started` | A generation request produced a route the reader can review, and whether the planner was a guest or signed in. |
| `plan_one_tap` | An empty-field action on `/plan` requested generation for a remembered area, located area or the starter, or could not select an area from location. It does not confirm generation success. |
| `stop_added` | An edit added a pub on the map or increased the number of distinct pubs in the planner. Count one action per edit. Blank slots, swaps and reordering do not count. |
| `plan_pub_loaded` | The planner loaded a linked pub. |
| `plan_pub_load_failed` | The planner could not load the linked pub. |
| `plan_pub_added` | The planner saved the incoming pub in a local draft. This can happen automatically on arrival. |
| `plan_night_added` | The visitor added the suggested group of pubs to a draft. This action can also count as one `stop_added` edit. |
| `plan_sign_in_shown` | The Plan sign-in prompt appeared. A visitor already signed in can skip this step. |
| `route_opened` | A route of two or more stops was drawn on the Map, and from which surface. |
| `crawl_locked` | A plan was locked, with its stop count. Unsigned, so it counts plans `plan_accepted` cannot. |
| `plan_draft_saved` | An anchored one-stop draft was kept. |
| `plan_accepted` | A grounded, route-ready three-stop plan was verified server-side. |
| `plan_saved` | The composer finished saving the Plan and route details. A retry can finish a save without creating a new Plan. `resumed` indicates a return from sign-in. |
| `plan_created` | The server confirmed a new Plan in the composer, Fair Pint, a hosted crawl, Meet here tonight, a repeat night or a successful crew setup. Count the stops. Replayed requests and shortlist votes do not count. |
| `plan_completed` | The night ended, how it ended, and whether it had a crew. The crew answer is the server's, minted on the completion receipt: see METRICS.md 2.2. |
| `late_food_viewed` | The food ending's shortlist was shown. See 5.10. |
| `late_food_added` | A food ending was taken. See 5.10. |
| `memory_reviewed` | The night was read back. |
| `story_published` | The night became a public story. |
| `meaningful_core_action` | The roll-up denominator for Weekly Meaningful Pubmaxxers. |
| `crew_committed` | A plan reached two committed humans. |
| `next_night_committed` | A finished night turned into the next one. The crew night loop's north star. |
| `venue_accepted` | A pub was accepted into a plan, and what context came with it. |
| `planning_handoff_opened` | A surface handed the planner a pub. |
| `night_description_submitted` | The describe-first field was used. |
| `planned_night_action` | An action was taken on a planned night. `swapped` also records a confirmed host acceptance of a route proposal. It is an action count, not a count of unique crews. No proposal, venue, member, or Plan identifier is included. |
| `draft_recovered` | A recovered draft was offered and taken. |
| `plan_vibe_vote` | The crew voted on the mood. |
| `tour_complete` | The guided tour finished, or did not. |
| `night_mode_active` | The night surface was active. |

### 5.5 Invites, crews and the friend graph

| Event | Answers |
|---|---|
| `invite_created` | A host minted an invite link. |
| `invite_redeemed` | A guest unlocked collaboration with it. See the [invitation response definitions](METRICS.md#32-invitation-response-measures). |
| `plan_shortlist_created` | An organiser created a group night shortlist. |
| `plan_shortlist_shared` | An organiser tapped WhatsApp or copied the link. This measures a share action. |
| `plan_shortlist_invite_opened` | A browser opened a group night invite without recognised host capability. Reloads can emit again. This measures opens, not unique friends or attendance. |
| `plan_shortlist_vote_submitted` | A guest saved or changed their choice of pub. |
| `plan_shortlist_confirmed` | An organiser confirmed a pub and time. This does not establish attendance. |
| `plan_invite_sent` | A share action occurred. Older builds also reported copies here. Apply the [invitation measurement definitions](METRICS.md#32-invitation-response-measures) to its channel. |
| `content_shared` | Something left through a share channel, and which surface it came from. |
| `plan_invite_opened` | An invite was opened by someone other than the host. The host's own landing after Lock is not counted. |
| `plan_invite_link_copied` | The link was copied. |
| `plan_invite_link_rotated` | The link was rotated. |
| `invite_page_viewed` | The public invite page was seen, and whether it already had replies. |
| `invite_rsvp_submitted` | Someone submitted Going or Maybe. Includes updates and distinguishes a first name from an account. Declines are excluded. |
| `invite_map_opened` | The invite sent somebody to the Map. |
| `open_crawl_opened` | A host opened a locked plan up to strangers. |
| `crew_join_requested` | Somebody requested a crawl place from a public preview or a preview with a host handle, including an unlisted share. |
| `crew_join_accepted` | The host let a join request in. |
| `crew_arrived` | A hosted night reached a guest arrival band. [METRICS section 3.3](METRICS.md#33-the-host-loop-and-hosted-night-arrivals) owns the counting rules and limits. |
| `out_tonight_beacon_on` | The crew-only beacon went on. |
| `out_tonight_beacon_off` | It went off. |

### 5.6 Tonight, Out and the night surfaces

| Event | Answers |
|---|---|
| `tonight_screen_view` | Tonight was opened. |
| `tonight_filter_select` | A tonight filter was used. |
| `tonight_vibe_select` | A mood chip was pressed. |
| `tonight_result_opened` | A tonight row was opened, and on what locality basis. |
| `out_filter_select` | A Tomorrow or Weekend window was chosen on Tonight. |
| `out_card_opened` | A Tomorrow or Weekend listing on Tonight was opened, and from which source. |
| `night_moment_saved` | A moment was kept, and how visible. |
| `night_memory_created` | A memory was created. |
| `night_story_published` | A night story was published. |
| `recap_shared` | A recap was shared. |
| `recap_share_gate_opened` | A crew stepped toward the share consent flow. |
| `recap_viewed` | A published recap was read. See 5.10. |
| `briefing_viewed` | The morning brief was on screen. See 5.10. |
| `briefing_opened` | The brief was reached from its own notification. See 5.10. |

### 5.7 Pub Pal and the concierge

| Event | Answers |
|---|---|
| `concierge_ask` | Somebody asked the concierge. |
| `concierge_result_tap` | An answer was taken. |
| `pub_pal_summoned` | The Pal was called from a surface. |
| `pal_quest_asked` | The Pal asked today's price quest on /near. |
| `pal_quest_stamped` | An answer to the quest landed today's stamp in the price passport. |
| `pal_passport_viewed` | A price passport with at least one stamp was opened on /pal. |
| `pal_lead_started` | The Pal began to walk the way the reader chose to the next stop. Counted once for each chosen way. |
| `night_directions_opened` | Directions to the next pub were opened from the Night card, on our map or in a maps app. |
| `night_arrival_undone` | An "I'm here" tap on the Night card was taken back. |
| `voice_started` | A Pub Pal voice session connected. See 5.10. |
| `voice_ended` | A connected voice session ended, and why: the reader stopped it, the page went out of sight, it disconnected, it hit the cap, or it failed. |

### 5.8 Identity and account

| Event | Answers |
|---|---|
| `sign_in_ask_shown` | A signed-out person saw the sign-in sheet, the header sign-in panel or the `/login` form, and what they were asked for. "More ways to sign in" moves from the sheet to the page, so it counts both. The panel's "Open full sign-in page" link counts both too. The in-page prompts keep their own events. |
| `sign_in_initiated` | Which door a sign-in started at. |
| `user_signed_up` | A sign-in landed within five minutes of the account's first verification (`confirmed_at`). Only the tab completing the active callback reports it. Outside that exchange, a tab skips the report if the browser already holds the account. |
| `user_signed_in` | A person signed in. A session restored on a page load does not count. |
| `user_signed_out` | A session ended. |
| `account_switched` | A device moved between accounts it already holds. |
| `account_claimed` | A handle was claimed. The source is `pub` when the reader has a pending Want to Visit request for this pub. Otherwise it is `auth`. |
| `pub_visit_save_requested` | A reader asked to add a pub to Want to Visit on its page. `account` is `guest` or `signed_in`. |
| `pub_visit_saved` | The server confirmed a new addition. `resumed` means the reader returned from sign-in or handle setup. Repeat confirmations and removals do not count. |
| `social_account_connected` | A public social handle was linked, and how. |
| `founding_grant` | A claim landed inside the first hundred. |
| `message_attach_selected` | Which attachment door a message used. |

`user_signed_up` is an estimate of a recent verification. It does not
prove a unique new account. `account_claimed` records successful claims, but
the anonymous event stream cannot establish unique accounts or first-ever
claims. A genuine unique verification measure remains unknown.

### 5.9 Install, platform and health

| Event | Answers |
|---|---|
| `pwa_install_prompt_available` | The browser offered an install. |
| `pwa_install_completed` | The install landed. |
| `pwa_standalone_launch` | The app opened installed. |
| `error_shown` | An error notice was put in front of a reader, on which surface, and of which kind. |

### 5.10 The four loop moments

The four moments #252 named and nothing sent until 5 September 2026. Each is one
half of a ratio, so they are read as pairs and never on their own.

| Event | Answers |
|---|---|
| `late_food_viewed` | A night reached its last stop, asked for food, and was shown a shortlist. The denominator, reported for an empty shortlist too. A read that failed, or has not answered, sends nothing. |
| `late_food_added` | That shortlist was taken, and how confident the chosen place's hours were. |
| `briefing_viewed` | The morning brief was on screen, whether a profile shaped it, and whether the reader's own mutes filtered a pick out. |
| `briefing_opened` | The brief was reached from the daily-brief notification itself. A strict subset of `briefing_viewed`. |
| `voice_started` | A Pub Pal voice session really connected. Never the tap: a refused grant or a denied microphone is a session that did not start. |
| `recap_viewed` | A PUBLISHED recap was read, and whether its link was public or unlisted. |

Four limits that decide how these are queried.

- **`recap_viewed` is not the private recap.** `/plan/[id]/recap` reports
  `memory_reviewed` and always has. Counting both as one read would double every
  recap figure, so the private surface has exactly one name and the published one
  has exactly one name.
- **`briefing_opened` needs the marker.** It fires only on an arrival carrying the
  daily brief's own landing marker (`lib/briefingArrival.ts`), which
  `broadcastDailyBrief` writes and the service worker preserves. A brief sent
  without that URL reads as zero opens, not as zero pushes.
- **`late_food_viewed` bands at two values.** `MAX_LATE_FOOD_HANDOFFS` caps the
  served shortlist at three, so `0` and `1-3` are the whole vocabulary. A third
  band would be a value nothing can send.
- **None of the six is a Weekly Meaningful core action.** Five are impressions,
  and `meaningful_core_action` counts value taken rather than a surface seen. The
  sixth, `late_food_added`, is a real action whose night the roll-up already
  holds: the ending save that reports it is the same POST that mints
  `plan_completed`, so a second roll-up call beside it would count one night
  twice. `WEEKLY_MEANINGFUL_CORE_ACTIONS` is typed to exclude the six, so a fold
  is a compile error, and `__tests__/loopMomentEvents.test.ts` holds the
  sanitizer to the same answer.

## 6. Every registered name has an emitter

There is no list here any more, and that is the change.

This section used to name 18 events that were in the registry and sent by
nothing in `app`, `components` or `lib`: `cmdk_open`, `drop_logged`,
`planned_night_status_changed`, `pub_pal_adopted`, `pub_pal_memory_changed`,
`planning_handoff_preserved`, `map_search_ran`, `guest_plan_participated`, the
five London Capture district names, both `claim_*` steps, and the three
open-plan names. A tile built on one of them read zero for ever, and that zero
was indistinguishable from a real one.

All 18 are **deleted**. A name and its emitter land in the same commit, which
is the rule the six loop moments in 5.10 already followed.

The defence for keeping an emitter-less row was that the sanitizer must know an
event's shape before its first event arrives. That is a promise about a surface
that is COMING, and it is still the right answer for one: register the name in
the commit that builds the surface. It was not the right answer for a surface
that was cancelled, never built, or lost its emitter, which is what all 18 were.
Two of them (`claim_started`, `claim_completed`) were explicitly known dead and
kept "for schema compatibility" with events that will never arrive.

What the fence proves is the cheap half: that each name is referenced from a
file that can emit. Whether a call site really fires, and fires once, stays each
event's own test's job (`components/map/useVenueSheetOpened.ts`, the
loop-moment latch, the verified completion receipt). The cheap half is the one
that was missing: all 18 failed at this bar, and nobody noticed for months.

## 7. What this plan will not measure

- **A person.** No account identity joins `distinct_id`. ADR 0009.
- **A place a stranger looked at.** `venue_sheet_opened` names a layer, never a venue.
  Our own database keeps daily totals for each pub, with no visitor (METRICS, "Pub daily counts").
- **A server-minted confirmation.** See 3, tile 4.
- **Engagement on excluded pages.** The [browser SDK contract](POSTHOG_SAMPLING.md)
  owns page-exit measurements and their privacy limits. These measurements do not
  add duration or scroll properties to the named product-event registry.
- **All traffic.** Off choices, DNT, blockers and delivery failures leave gaps. Daily uniques are estimates.

## Imported pub lists

`pub_list_import_started` counts submitted pasted lists.
`pub_list_import_matched` reports the matched, ambiguous and unmatched line counts after matching succeeds.
`pub_list_import_routed` counts generated crawls that contain only pubs from the selected cluster.
These events measure the import funnel with analytics enabled. They contain no pasted text, source URL, handle, venue ID or coordinates.
A saved import is a private night draft. It does not count as an accepted plan.
