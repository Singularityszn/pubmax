# PUBMAXX metric definitions

Owner: captain. This file is the canonical definition of the north star and of every
supporting measure: what each one counts, what it is divided by, and what it may not
be read as. `docs/analytics/TRACKING_PLAN.md` says what each EVENT answers and owns
the release metric; this file says what each NUMBER means. The registry itself stays
the source of truth for names and props (`lib/analyticsEvents.ts`).

Read section 1 before writing any query. Every figure below depends on it.

## 1. The clauses every query carries

### 1.1 Environment and release

Every event carries three attribution properties, stamped by
`lib/analyticsAttribution.mjs` on both transports:

| Property | Meaning |
|---|---|
| `environment` | `production`, `preview`, `development` or `internal-test`. Nothing else exists |
| `release` | The first 7 characters of the commit the build was made from. Absent when the build could not name its commit |
| `schema_version` | `3` means daily cookieless identity. `2` used persistent device identity |

A product figure is a figure about `production`. Every query in this file therefore
opens with the same fragment, and a query that omits it is answering about a mixture
of drinkers, reviewers and our own browser suite:

```sql
AND properties.environment = 'production'
```

Two rules ride with it.

1. **A row with no `schema_version` is unattributed, never production.** Version 1 is
   every row written before the attribution shipped. It states nothing about where it
   came from. A trend that crosses that date is read as two series, or the window
   starts after it. History is never reinterpreted.
2. **`$host` is a hash input, not the deployment filter.** Both visitor transports
   send it. Filter production with `environment` and daily identity with
   `schema_version = 3`. Schema 2 used persistent devices. Never mix the series.

### 1.1a Web, iOS or Android

Every event and browser pageview carries `platform`: `web`, `ios` or `android`.
`ios` and `android` mean the Capacitor app. `web` includes an installed PWA.
Rows written before the property shipped have no `platform`. Read them as unknown,
never as `web`.

### 1.1b Daily unique visitor estimates

Exclude fixed server telemetry with `properties.$lib != 'pubmaxx-server'` from all visitor counts.
Count a visitor only from a `$pageview`. A visitor with relayed product events and no page view is not a visitor.
A daily unique is an estimate. People who share a network and browser merge.
One person who changes network counts twice. Adding days counts a person once
per day visited. A weekly total is visitor-days, not weekly unique people.
Account DAU, WAU and retention come from our own database (Account activity below).
No account identity joins these analytics events. Never join visitor identities
across days, calculate individual retention, or act on one visitor.
Collection is on by default, except for the off switch, earlier No thanks,
Do Not Track, blockers and failed delivery. Counts therefore do not prove
that every visit arrived. Startup waits for the first map pin frame (or the
existing readiness ceiling), or load plus idle elsewhere. Early exits get a
best-effort pageview beacon. The off switch stops new measurements, while
already collected batches can finish sending. PostHog processes grouped
statistics in the EU.

### 1.2 What may count as a kept action

A kept action is an outcome the server already wrote down. Only these ride the
verified delivery lane, which mints a signed token from the durable subject, claims a
receipt before the event is forwarded, and refuses a repeat of the same subject:
`plan_draft_saved`, `plan_accepted`, `crew_committed`, `crew_arrived`, `plan_completed`, and
`meaningful_core_action` with `action` of `plan_accepted` or `plan_completed`
(`app/api/events/route.ts`, `lib/verifiedAnalytics.server.ts`,
`lib/analyticsReceiptStore.ts`).

Three consequences.

- A failed or cancelled action mints no token, so it can never reach these figures.
- A retried delivery reports the same night once. `crew_committed` is keyed on the
  plan and its night, `crew_arrived` on the plan, its night and the band, and
  `plan_completed` on the completion, so a repeat is refused as already delivered.
- Every other event is an impression or an attempt. An impression may be half of a
  ratio. It is never a kept action.

### 1.3 Daily journeys

The provider assigns daily identity from calendar day, user agent, address and
host. The browser and named-event relay send matching inputs and fresh events.
Named events carry no browser session ID. Use a same-day time window over
`distinct_id` for funnels. Coarse paths still differ between the two transports.

## 2. The north star: weekly repeating crew nights

**The contract.** A group that plans an outing together, completes it, and comes
back the following week.

A night qualifies when all three are true.

1. **It is an eligible plan.** A host accepted a route (`plan_accepted`, verified).
2. **A second person joined it.** At least one participating account other than the
   host committed to that plan. The server proves this rather than the browser:
   `POST /api/plans/[id]/join` mints a `crew_committed` token only for the join that
   first takes the roster to two, and the token's subject is the plan and its night,
   so one plan-night reports one crew night however many guests arrive.
3. **It was completed explicitly.** Somebody saved an ending for that night
   (`plan_completed`, verified). A night that simply stopped is not a completion.

**Repeat cannot be measured with daily analytics identity.** Weekly repeating
crew nights remains a product goal. Its account-based measure belongs in the
separate database activity work. Do not join daily `distinct_id` values across
weeks or label visitor-days as returning people.

### 2.1 What the stream can answer today

Report separate weekly counts of server-verified `crew_committed` and
`plan_completed` events. Report `plan_completed` with `crewNight = true` as crew
completions. These are grouped event totals, not unique crews or repeat rates.

### Check whether group nights reach PostHog

Run [group-night-delivery.sql](group-night-delivery.sql) in PostHog with test accounts excluded and a date range covering complete days. The query counts events in regular production traffic. A day with no recorded events has no row. A zero means no matching event arrived under these filters. It cannot distinguish missing instrumentation from inactivity.

1. Check the release and page views first. A day before `plan_step` shipped cannot answer a question about manual steps.
2. Compare deliberate steps with automatic requests. Use [Plan arrivals](plan-arrivals.sql) for same-day visitor estimates. A pub loaded from a link is not evidence of a deliberate edit.
3. Read saves, share actions, copies and RSVP submissions separately. The RSVP count includes updates to Going or Maybe and excludes declines. These are independent totals across people, devices and nights. Do not divide adjacent columns to claim conversion.
4. Compare verified joins and endings against a known, consented pilot night. A group ending needs `crewNight=true`. Do not combine a missing flag with an explicit solo ending.
5. If a confirmed outcome is absent, run `npx --no-install vitest run __tests__/eventsRoute.test.ts __tests__/crewNightCommitted.test.ts __tests__/planCrewNightBeacon.test.tsx`. Compare the local provider payload with the production event names and filters. A passing local check cannot confirm production delivery.

### 2.2 The one gap, closed

`plan_completed` used not to say whether the night it ended had a crew: a solo night
that reached its last stop reported exactly what a night of six reported, so
"crew nights completed" could not be stated as a number at all.

It now carries `crewNight`, one low-cardinality boolean saying whether the completed
night's roster reached `CREW_NIGHT_MIN_PARTICIPANTS` (two). Three things make it the
smallest honest close rather than a new identity surface.

- **The server decides it.** The value is minted on the completion receipt
  (`completionLoopEventTokens` in `lib/verifiedAnalytics.server.ts`) from the roster
  the store already answered with, and it is signed into the delivery token, so a
  browser that flips the answer gets a token that no longer verifies and the event is
  discarded rather than counted.
- **It is the same threshold `crew_committed` is minted on** (`lib/crew.ts`), so the
  two halves of the ratio cannot come to mean different sizes of night.
- **It adds no join key.** A plan id, or any per-plan key, would answer the same
  question and is refused: it would link two devices to one night, which is exactly
  the identity join ADR 0009 rules out.

```sql
-- Crew nights completed, as a share of completions.
SELECT
    toStartOfWeek(timestamp) AS week,
    countIf(properties.crewNight = true) AS crew_nights_completed,
    count() AS completions_with_crew_status
FROM events
WHERE event = 'plan_completed'
  AND properties.crewNight IS NOT NULL
  AND properties.environment = 'production'
  AND timestamp >= now() - INTERVAL 90 DAY
GROUP BY week
ORDER BY week
```

Two limits ride with it. A completion whose receipt was minted before this shipped
carries `ending` alone, so `crewNight` is **absent** rather than `false` on those
rows: filter on `crewNight = true` against a denominator of rows that carry the
property at all, never against every completion ever recorded. And this closes the
crew question for one night; clauses 2 and 3 of the north star for the SAME night
still cannot be joined at row level, for the reason 2.1 gives.

## 3. Supporting measures

Every row states its own denominator. A measure with no denominator is a count, and a
count is never reported as a rate.

| Measure | Numerator | Denominator | Read it as |
|---|---|---|---|
| First action within 60 seconds | See TRACKING_PLAN 2.1 | Landings in the same window | The release metric. This file does not restate its query |
| Plan reaches a crew | `crew_committed` in the week | `plan_accepted` in the week | Two weekly counts, never a row-level join. Both are one per plan-night |
| Night completed | `plan_completed` in the week | `plan_accepted` in the week | Includes solo nights |
| Crew night completed | `plan_completed` with `crewNight = true` | `plan_completed` rows carrying `crewNight` at all | Never against every completion: a pre-`crewNight` receipt has no answer. See 2.2 |
| Weekly meaningful pubmaxxers | Daily distinct `distinct_id` with `meaningful_core_action`, added across the week | Daily distinct `distinct_id` with any event, added across the week | The roll-up in `WEEKLY_MEANINGFUL_CORE_ACTIONS`. Five actions, no impressions |
| Invite opened | `plan_invite_opened` | `plan_invite_sent` | Use the share actions in [3.2](#32-invitation-response-measures). Share actions and opens can occur on different devices. The weekly ratio does not measure delivery. |
| Near answers served | `near_answer_ready` with `resultBand` other than `0` | All `near_answer_ready` | An empty answer is reported, so the denominator is honest |
| Pub price loop | `price_submitted` where `source = 'pub'` | `price_submit_viewed` where `source = 'pub'` | The denominator includes closed forms. Use `price_submit_opened` to inspect visible entry steps and `price_submit_failed` for failures. |
| Quick price completion | `pub_price_attempted` then `price_submitted` with source `pub` | Visitor-days attempting a quick price | Use ordered steps within 30 minutes. |
| Pint Drop price completion | `pint_drop_price_attempted` then `pint_drop_price_submitted` | Visitor-days attempting a priced Pint Drop | Use ordered steps within 30 minutes. This estimates conversion per visitor-day, not per request. |
| Pint Drop prices | `pint_drop_price_submitted` | Not a rate | A successful full Pint Drop with a stored positive price. Note-only Moments are excluded. |
| Guest comparison to published vote | Daily visitor estimates that reach `plan_shortlist_created` through the ordered steps | Daily visitor estimates with `pub_comparison_guest_result_viewed` | The ratio estimates same-day progress. It cannot establish account conversion. |
| [Street round actions](TRACKING_PLAN.md#public-street-round) per 1,000 views | 1,000 times the count of one `roundAction` such as `requested`, `pick` or `directions` | `street_round_interaction` events with `roundAction = visible` in the same window | Report each action separately. Repeated taps count. No rate is available without recorded views. These counts cannot identify groups or recipients. |
| Loop moments | Each of the six in TRACKING_PLAN 5.10 | Its own pair | Read as pairs. Neither line alone says anything |
| Release health | `$web_vitals` p75 by `$pathname` | Not a rate | Compare across `release` to see what a deploy moved |

### 3.1 Plan creations and crew milestones

Report `plan_created`, `crew_committed` and `plan_completed` separately.
One host and three guests produce one creation and one first-two-person crew milestone.
They describe the same outing. Later joins do not produce another crew milestone.
Public RSVP records intent and does not prove crew membership.

The historical `nights_planned_per_week` formula added creations and crew milestones.
That sum counts activity events, not unique outings, completed outings or people.
Grouping by `distinct_id` cannot deduplicate one outing across devices.
No plan identifier may be added to public events to join these devices.

### 3.2 Invitation response measures

The classic invitation measures below exclude group night shortlists.
For shortlists, report the [shortlist events](TRACKING_PLAN.md#55-invites-crews-and-the-friend-graph) separately, without joining devices by Plan id or share token.
Share actions do not prove a friend opened the link. Opens and confirmations do not prove attendance.
Ask the first five real pilot groups whether they chose a pub and actually went. Record reported drop-offs before widening the pilot.

Share actions count `plan_invite_sent` rows whose `channel` is not `copy`.
Clipboard actions count `plan_invite_link_copied` and `plan_invite_sent` with `channel=copy`.
`components/share/ShareBar.tsx` still emits the latter. These events do not prove delivery.

| Measure | Numerator | Denominator | Limits |
|---|---|---|---|
| Invite redemption ratio | `invite_redeemed` count | `invite_created` count | Same reporting window. Redemptions can include invitations created before that window |
| Public invite RSVP ratio | `invite_rsvp_submitted` count | `invite_page_viewed` count | Going and Maybe submissions per view, including updates. Excludes declines. This does not count unique guests or crew joins. |
| Public invite map-open ratio | `invite_map_opened` count | `invite_page_viewed` count | Map-open events per view, not unique guests |

The historical `k_factor` label incorrectly names invitation response ratios.
A viral coefficient needs invitations per eligible user and attributable new users per invitation.
These event ratios alone cannot establish that coefficient.

For a per-planner rate, state which devices qualify as planners and the reporting window.
For cohort conversion, define the invitation creation period and the redemption observation period.
Deduplicate by the non-secret `inviteId` before treating redemption events as unique invitations.
The [invite delivery notes](../METRICS_FUNNEL.md#2-invites-per-planner-and-invite-redemption-ratio) describe the unresolved replay limitation.

These corrections change documentation only. Existing saved reports require owner review before their names or definitions change.
Keep old report exports with their original definition and reporting dates.

### 3.3 The host loop and hosted-night arrivals

The launch metric is hosted nights where 4 or more people other than the host
arrived. `crew_arrived` measures arrivals on private hosted plans and open crawls.
Count events with `guestsArrived = 4+`.

- `crew_arrived` counts guests currently marked "Here" on a private hosted plan page
  or by active open-crawl members on their crew page.
  The host is the first seat by join order and is never a guest.
  Open-crawl writes exclude inactive members from the guest count.
- Each qualifying band counts once for the plan's scheduled London date.
  Count one band. Never add the bands together.
  A later status change does not remove a delivered event.
- Every member's successful status write can carry the receipts, including the host's write.
  A browser with analytics enabled can deliver them. Another member's later copy can retry a failed delivery.

The receipt window starts at London midnight on the plan's scheduled date.
`crewArrivedEventToken` in `lib/verifiedAnalytics.server.ts` defines its expiry.
The [crew-status guards](../API_CONTRACTS_THE_LOCAL.md#crew-status) apply throughout this window and beyond it.
Successful status writes within the window can report arrivals beyond the scheduled evening.
Outside this window, successful private Plan status writes carry no arrival receipts.
Open-crawl writes use the shorter window in the
[arrival API contract](../WRITE_SURFACE_CERTIFICATION.md#appapisocialcrewscrewidarrival-route-89).

| Measure | Numerator | Denominator | Limits |
|---|---|---|---|
| Hosted nights with 4 or more guests | `crew_arrived` with `guestsArrived = 4+` | Not a rate | At least four guests must be marked "Here" in the same status-write response. Consent and successful receipt delivery are required |
| Join acceptances | `crew_join_accepted` count | Not a rate | Includes all crawl visibility settings. Declines, cancels and time to answer are not measured |
| Requests per opened crawl | `crew_join_requested` count | `open_crawl_opened` count | The [tracking plan](TRACKING_PLAN.md#55-invites-crews-and-the-friend-graph) owns request emission scope. Requests include crawls outside the denominator's public-opening flow. Two weekly totals, not unique crawls or a matched cohort. The acting browser must have analytics enabled |

`crew_committed` rides only the joining guest's browser, and it sends nothing
when that guest has analytics off. A missing analytics event does not prove
that nobody joined. Account activity must be measured separately in our database.

### 3.4 Guest comparison and vote use

Tile 7 uses the daily cookieless `distinct_id`. It counts an eligible
comparison, a guest vote preview, a sign-in request, a provider start,
a recent verification, a handle claim and poll publication in order.
Each step requires `properties.environment = 'production'` and
`properties.schema_version = 3`. The daily identifier changes at the day
boundary. A journey that crosses it can appear incomplete. Shared networks
can combine visits. Never infer that a single browser or person took every step.

`user_signed_up` means a sign-in landed within five minutes of `confirmed_at`.
This is an estimate, not a count of unique first verifications. The exact count
of genuinely new accounts is unknown because the analytics stream carries no
account identity. `account_claimed` counts successful handle claims. It cannot
prove unique accounts or first-ever claims.

Read `plan_shortlist_created`, `plan_shortlist_shared`,
`plan_shortlist_invite_opened`, `plan_shortlist_vote_submitted` and
`plan_shortlist_confirmed` as separate event counts. The host and guests can
use different devices. There is no plan key to join them. A share is an action,
not delivery. Invite opens do not identify unique mates. A vote event records a
successful changed choice, not a unique voter. Confirmation does not prove
attendance. The count of unique mates and the account-level conversion rate
remain unknown.

`pint_drop_price_submitted` counts only after the Pint Drop save response
contains a positive stored price. The retry for an unsaved rating reuses the
same in-memory latch, so one saved Pint Drop does not count twice. The dashboard
does not add `night_moment_saved` to this price count. That event also includes
note-only Moments and cannot serve as a price contribution measure. This count
is successful submission events, not unique underlying prices across separate
product surfaces.

### 3.5 Search and answer referrals

Tile 8 in [the weekly dashboard](weekly-dashboard.json) counts visitor-days over
the previous seven complete UTC days. Split them by the first recorded page
template and its referring origin. A tie for the first pageview drops the day.
The query filters production schema 3 at every step and excludes flagged bots.

1. Count a first pageview to a public discovery page from a listed engine or the separate ChatGPT campaign group.
2. Count a pub route view, including a direct landing, or a later `venue_sheet_opened`.
3. Require a later `plan_created` on the same day.
4. Require a later `plan_invite_sent` through `native`, `whatsapp` or `x`. Divide these visitor-days by step 1.

Search referrals approximate organic traffic. The query accepts missing, organic
and referral campaign media. Untagged paid clicks can still enter. Blocked SDKs,
missing origins and unlisted engines leave gaps. Pub routes include closure notices
and failed lookups. The daily estimate cannot prove
that the same person or Plan reached both steps. A share action cannot prove delivery.

The [search action report](https://eu.posthog.com/project/219466/insights/geTxi8yK)
and tile 8 count Ecosia as search. A recognised referrer takes precedence.
Only a missing, empty or direct referrer with an exact `chatgpt.com` campaign
source qualifies for `ChatGPT tag only`. The same medium filter applies.
Keep this group separate from answer engine referrals.

The [saved action query](search-actions.sql) uses the PostHog `{filters}`
placeholder with the last seven days and the project test account filter.
It excludes today. For each entry template and source, divide visitor-days with
a guide pub, menu, directions or Plan tap or a venue acceptance by arrivals.
The 60-second column counts the subset with a first such action within
60 seconds of landing. A booking click counts separately and cannot confirm
a reservation. The query also reports visitor-days with a price list tap
(`price_list_days`) or a pub map tap (`pub_map_days`). These columns can
overlap. Neither tap changes the definition of `useful_days`. Check that
each emitter is live before interpreting zeros.

The action report also includes the public crawl directory (`/crawls`) and
referrals that land on `/plan`. Exclude both rows when comparing with tile 8.
A linked pub can load and join a draft automatically. Neither event counts
towards `plan_action_days`. That column counts a Plan tap on a pub, guide, map
pin or creator list, a handoff from the map to Plan, a one-tap request,
**Add both pubs**, or a manual start, generate or save request. Multiple
actions on the same visitor-day count once.

Individual additions count only when the planner sends `stop_added` with
`surface=plan`. A build that sends this event only from the map cannot
measure individual Plan additions.

Read save submissions, validation blocks, failures, creations on `/plan` and
successful saves separately. A visitor can retry or resume a save. The same
visitor-day can appear in several columns. These are independent counts after
landing. Check which emitters shipped before interpreting zeros. A missing
event cannot prove that a visitor abandoned a Plan.

Both reports include local drink guides, city pages, named crawls and public
price tools. Earlier builds dropped some of these page views. Compare the
same entry templates across releases before attributing a rise to search.
An inline `price_submit_opened` sign-in prompt can appear while browsing.
Use `pub_price_sign_in_started` to measure a choice to sign in for a price.

Measure answer citations separately. Generate a blank sheet with
`npm run --silent report:answer-citations -- --template`. Use `--help` for the
scoring key. For each engine, divide checked questions with a verified relevant
link by all checked questions, including searches that showed no answer.
Report the numerator, denominator and date. Compare complete sheets with the
same questions and search settings. A referral alone never earns a citation.

## 4. What this file will not define

- **A revenue or a saving.** No counterfactual exists for what a drinker would have
  paid otherwise, and nothing in the tree derives one (`lib/dealsHonesty.ts`).
- **A person.** Daily uniques estimate visitor-days, never people. ADR 0009.
- **A rate over all traffic.** Consent gates both transports, so every figure is a
  figure about visitors with analytics enabled.
- **A server-minted confirmation.** No visitor preference stands behind it. TRACKING_PLAN
  section 3, tile 4.
- **A guest-only depth figure.** `guest_plan_participated` was registered and never
  emitted, and is now deleted with the other seventeen orphan names
  (TRACKING_PLAN 6). The honest answer is unchanged: guest depth is unmeasured, and
  it stays unmeasured until a surface sends something.

## Account activity

Account DAU, WAU and MAU count distinct signed-in accounts with a visible activity signal in the current UTC day, the last 7 UTC days and the last 30 UTC days, respectively. A window is not counted until its full period follows the start of collection. These signals can miss activity when a browser blocks requests or a person leaves the app before the signal runs.

PostHog reads the same days from the warehouse view `analytics_export.account_activity_days`: one row per account per active UTC day, keyed by `account_key`, with `signup_day`. An account with no recorded day has one row with an empty `active_day`, so a signup-day cohort counts every account. Retention for a cohort is the share of its keys with a row N days later. Days are recorded only since migration 0319 went live, so earlier cohorts have no early days. `analytics_export.plans_daily` counts Plans by UTC creation day, city of the first stop (or the anchor pub) and stop count. `analytics_export.pint_drops_daily` counts visible Pint Drops (the public feed rule) by UTC day, city and pint price band. A non-pint serving is its own band. `analytics_export.community_prices`, `analytics_export.drinks` and `analytics_export.pub_heritage` copy the price, drink and heritage tables without any column that names a person. `community_prices` holds only rows that are not hidden. Never join these views to visitor events.

## Pub daily counts

`venue_daily_counts` (migration 0325) holds one total for each pub, London day and signal: `opened`, `directions`, `menu`, `booking` and `shared`. They count the pub's own map card, sheet and page, its card in the pub list and the meeting invite. Directions from a Plan, crew, guide or Near list are not counted. These are actions, never people. One page load adds at most one to each signal of a pub, so a reload counts again. The pub's own staff count too. A script can inflate a total up to the event route's rate limit, so never charge a pub by these figures.

The first `count_day` in the table is the day counting began. Never report an earlier day as zero. Off choices, Do Not Track, blockers and known bots add nothing. Plans, saves and table requests have their own tables, so they are not counted here. Rows are kept for 25 months.

### Did someone act on a linked pub?

Use [Plan arrivals](plan-arrivals.sql) as a PostHog SQL insight on Plans & invitations.
Select complete UTC days and exclude test accounts. Each anonymous visitor-day with
both a `$pageview` and `plan_pub_added` counts once. The app can add a linked pub without a tap.

- **Recorded Plan action** counts a pub or map handoff in the 30 minutes before the
  first add, or a manual start, route request, stop edit, **Add both pubs**, one-tap request or
  save action in the 30 minutes after it. Count creations only on `/plan`. A generated route alone can come
  from an automatic handoff. Step events and Plan stop additions count only after their respective emitters ship.
- **Search link only, possible automation** isolates a single Plan page view from
  the listed Google or Bing domains and a linked pub load. Only automatic adds
  and web vitals can accompany it. A person can also leave this way.
- **Unconfirmed arrival** keeps the remaining adds visible.

This diagnostic covers PostHog Regular traffic. Keep all three rows in the report.
Use recorded actions to study intent. A missing event cannot prove abandonment.
Daily identifiers reset at midnight, so the windows end at the day boundary.
