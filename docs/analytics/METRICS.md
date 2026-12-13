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
| `schema_version` | The version of the envelope. `2` is the first version that carries this table |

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
2. **`$host` is not the filter.** Browser SDK events carry `$host` because the SDK
   sends it. A named product event is sent from the server and carries no host at
   all, by design: a preview host is generated per deployment, so it is high
   cardinality and names a machine rather than a lane. `environment` is the one
   filter that works across both transports.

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

### 1.3 The three limits inherited from the tracking plan

A named event carries `$session_id` only when the browser SDK had one, its page is
the product-event surface in `path` (repeated in `$pathname`, a narrower vocabulary
than a pageview's), and no account identity ever joins the pseudonymous id (ADR
0009). Section 1 of `docs/analytics/TRACKING_PLAN.md` owns those facts. A window over
`distinct_id` stays the reliable session-shaped tool; a session funnel undercounts.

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

**Repeat** means the same `distinct_id` qualifies again in the following ISO week.

**Guest-only participation is a separate line.** A person who joins other people's
nights and never hosts one is a real and welcome pattern, and folding them into the
host figure would flatter it. `crew_committed` is emitted by the joining guest's
device, so guests already appear in the repeat measure on their own account.
The retired `guest_plan_participated` event has no emitter.
Guest-only depth remains unmeasured, rather than zero (section 6 of the tracking plan).

### 2.1 What the stream can answer today

The three clauses above are each measurable. What is NOT measurable today is clauses
2 and 3 for the SAME night, and the honest reason is a good one: no plan identifier
crosses the wire, so a `crew_committed` from a guest's device and a `plan_completed`
from whoever saved the ending cannot be joined at row level.

So the north star ships as a pair of weekly figures plus a repeat rate, and the pair
is read together:

```sql
-- Weekly crew nights, completions, and the devices behind them.
SELECT
    toStartOfWeek(timestamp) AS week,
    countIf(event = 'plan_accepted')  AS accepted_plans,
    countIf(event = 'crew_committed') AS crew_nights,
    countIf(event = 'plan_completed') AS completed_nights,
    uniqIf(distinct_id, event IN ('crew_committed', 'plan_completed')) AS crew_or_completing_devices
FROM events
WHERE event IN ('plan_accepted', 'crew_committed', 'plan_completed')
  AND properties.environment = 'production'
  AND timestamp >= now() - INTERVAL 90 DAY
GROUP BY week
ORDER BY week
```

```sql
-- Repeat: devices that qualified in one week and qualified again in the next.
WITH weekly AS (
    SELECT DISTINCT distinct_id, toStartOfWeek(timestamp) AS week
    FROM events
    WHERE event IN ('crew_committed', 'plan_completed')
      AND properties.environment = 'production'
      AND timestamp >= now() - INTERVAL 90 DAY
)
SELECT
    earlier.week AS week,
    count() AS qualifying_devices,
    countIf(later.distinct_id != '') AS repeated_next_week
FROM weekly AS earlier
LEFT JOIN weekly AS later
    ON later.distinct_id = earlier.distinct_id
   AND later.week = earlier.week + INTERVAL 7 DAY
GROUP BY week
ORDER BY week
```

The repeat denominator is the devices that qualified in that week. It is a device
count, not a people count, and it may never be reported as one.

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
| Weekly meaningful pubmaxxers | Distinct `distinct_id` with `meaningful_core_action` | Distinct `distinct_id` with any event | The roll-up in `WEEKLY_MEANINGFUL_CORE_ACTIONS`. Five actions, no impressions |
| Invite opened | `plan_invite_opened` | `plan_invite_sent` | Use the share actions in [3.2](#32-invitation-response-measures). Share actions and opens can occur on different devices. The weekly ratio does not measure delivery. |
| Near answers served | `near_answer_ready` with `resultBand` other than `0` | All `near_answer_ready` | An empty answer is reported, so the denominator is honest |
| Pub price loop | `price_submitted` where `source = 'pub'` | `price_submit_viewed` where `source = 'pub'` | The pub price panel funnel. Read `price_submit_failed` with `source = 'pub'` separately |
| Pint Drop prices | `pint_drop_price_submitted` | Not a rate | A successful full Pint Drop with a stored positive price. Note-only Moments are excluded. |
| Guest comparison to published vote | Daily visitor estimates that reach `plan_shortlist_created` through the ordered steps | Daily visitor estimates with `pub_comparison_guest_result_viewed` | The ratio estimates same-day progress. It cannot establish account conversion. |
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
| Public invite RSVP ratio | `invite_rsvp_submitted` count | `invite_page_viewed` count | Response events per view, not unique guests or crew joins |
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
  A consented device can deliver them. Another member's later copy can retry a failed delivery.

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
| Requests per opened crawl | `crew_join_requested` count | `open_crawl_opened` count | The [tracking plan](TRACKING_PLAN.md#55-invites-crews-and-the-friend-graph) owns request emission scope. Requests include crawls outside the denominator's public-opening flow. Two weekly totals, not unique crawls or a matched cohort. Each event requires the acting device's consent |

`crew_committed` rides only the joining guest's browser, and it sends nothing
without that guest's analytics consent. On 7 November 2026 production held two
plans that had reached two members (5 September and 23 October). The receipt
table was empty and PostHog had no `crew_committed` row, and no consented event
of any kind arrived around the 23 October join. A zero means no delivered,
consented event. It does not prove that nobody joined or consented.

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

## 4. What this file will not define

- **A revenue or a saving.** No counterfactual exists for what a drinker would have
  paid otherwise, and nothing in the tree derives one (`lib/dealsHonesty.ts`).
- **A person.** Every figure here counts devices that consented. ADR 0009.
- **A rate over all traffic.** Consent gates both transports, so every figure is a
  figure about consented visitors.
- **A server-minted confirmation.** Nobody consenting stands behind it. TRACKING_PLAN
  section 3, tile 4.
- **A guest-only depth figure.** `guest_plan_participated` was registered and never
  emitted, and is now deleted with the other seventeen orphan names
  (TRACKING_PLAN 6). The honest answer is unchanged: guest depth is unmeasured, and
  it stays unmeasured until a surface sends something.
