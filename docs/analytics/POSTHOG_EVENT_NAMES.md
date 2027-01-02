# PostHog product event names

Authoritative registry and sanitization: `lib/analyticsEvents.ts`. This file is the dashboard index for firstmate funnels.

## Auth

| Event | Properties |
| --- | --- |
| `sign_in_ask_shown` | `signInAsk`, with allowed values owned by [`lib/signInAsk.ts`](../../lib/signInAsk.ts) |
| `sign_in_initiated` | `provider` (`google`, `apple`, `microsoft`, `email`, `email_resume`, `handle_password`, `phone`) |
| `user_signed_up` | _(none)_ |
| `user_signed_in` | _(none)_ |
| `user_signed_out` | _(none)_ |
| `account_claimed` | `source` (`auth`, `pub`) |
| `pub_visit_save_requested` | `account` (`guest`, `signed_in`) |
| `pub_visit_saved` | `resumed` (boolean) |

## Saving a pub

| Event | Properties |
| --- | --- |
| `pub_save_requested` | _(none)_ |
| `pub_save_sign_in_required` | _(none)_ |
| `pub_save_resumed` | _(none)_ |
| `pub_save_confirmed` | _(none)_ |
| `pub_save_failed` | _(none)_ |

## Plan and crawl

| Event | Properties |
| --- | --- |
| `plan_step` | `step`, restricted to `PLAN_STEPS` in [the event registry](../../lib/analyticsEvents.ts) |
| `plan_started` | `account` (`guest`, `signed_in`) |
| `plan_one_tap` | `outcome`, with allowed values owned by `PLAN_ONE_TAP_OUTCOMES` in [`lib/analyticsEvents.ts`](../../lib/analyticsEvents.ts) |
| `stop_added` | `surface` (`map`, `plan`, `round`) |
| `crawl_locked` | `stops` (integer 1–10) |
| `route_opened` | `surface` (`map`, `plan`) |

## Pub comparison and vote

| Event | Properties |
| --- | --- |
| `pub_comparison_guest_result_viewed` | _(none)_ |
| `street_round_interaction` | [`roundAction`](TRACKING_PLAN.md#public-street-round) |
| `plan_shortlist_guest_previewed` | _(none)_ |
| `plan_shortlist_auth_requested` | _(none)_ |
| `plan_shortlist_created` | _(none)_ |
| `plan_shortlist_shared` | `channel` |
| `plan_shortlist_invite_opened` | _(none)_ |
| `plan_shortlist_vote_submitted` | _(none)_ |
| `plan_shortlist_confirmed` | _(none)_ |

## Price contributions

| Event | Properties |
| --- | --- |
| `price_submit_viewed` | `category`, `source` (`pub`, `food_place`) |
| `price_submit_opened` | `category`, `source` (`pub`), `step` (`editor`, `mission`, `sign_in_required`) |
| `price_submitted` | `category`, `source` (`pub`, `food_place`) |
| `price_submit_failed` | `category`, `reason`, `source` (`pub`, `food_place`) |
| `price_submit_outcome` | `category`, `outcome`, `source` (`pub`, `food_place`) |
| `pint_drop_price_opened` | _(none)_ |
| `pub_price_selected` | _(none)_ |
| `pub_price_saved_on_phone` | _(none)_ |
| `pub_price_posted_after_sign_in` | _(none)_ |
| `pub_price_sign_in_started` | _(none)_ |
| `pub_price_attempted` | _(none)_ |
| `pint_drop_price_selected` | _(none)_ |
| `pint_drop_price_sign_in_clicked` | _(none)_ |
| `pint_drop_price_restored` | _(none)_ |
| `pint_drop_price_attempted` | _(none)_ |
| `pint_drop_price_submitted` | _(none)_ |

## Pub and Pal

| Event | Properties |
| --- | --- |
| `pub_viewed` | `layer` (`curated`, `uk_base`), optional London borough `demandArea`, catalogue `pinBand` and link `offerType` |
| `lane_card_tap` | `dealLane` is true for a Discover deal card. |
| `offer_interaction` | `offerType` and `offerAction` from [offerSignals](../../lib/offerSignals.ts) |
| `voice_started` | _(none)_ |
| `pal_quest_asked` | _(none)_ |
| `pal_quest_stamped` | _(none)_ |
| `pal_passport_viewed` | _(none)_ |
| `pal_lead_started` | _(none)_ |
| `night_directions_opened` | _(none)_ |
| `night_arrival_undone` | _(none)_ |
| `table_request_sent` | `source` and `outcome`, with allowed values owned by `TABLE_REQUEST_SOURCES` and `TABLE_REQUEST_OUTCOMES` in [`lib/analyticsEvents.ts`](../../lib/analyticsEvents.ts) |
| `voice_ended` | `reason`, with allowed values owned by `VOICE_END_REASONS` in [`lib/analyticsEvents.ts`](../../lib/analyticsEvents.ts) |

## Share and errors

| Event | Properties |
| --- | --- |
| `content_shared` | `channel` and `surface`, with allowed values owned by `CONTENT_SHARE_CHANNELS` and `CONTENT_SHARE_SURFACES` in [`lib/analyticsEvents.ts`](../../lib/analyticsEvents.ts) |
| `error_shown` | `surface` (closed page surface enum), `kind` (`network`, `auth`, `validation`, `server`, `unknown`) |

## System (browser SDK via `/ingest`)

| Event | Notes |
| --- | --- |
| `$pageview` | Coarse route templates only |
| `$web_vitals` | CLS, FCP, INP, LCP |
| `$exception` | Redacted messages. Up to 30 first-party frames (`/_next/static/` on the page origin): file without query, function, line, column |
| `map_load_timing` | One per map visit: time-to-pins milestones, outcome (`painted`, `timeout`, `abandoned`), cold/warm and device class. Shape and saved p99 query: `docs/analytics/MAP_LOAD_TIMING.md` |

## Server capture (no reader behind it)

| Event | Properties |
| --- | --- |
| `$ai_generation` | `$ai_model`, `$ai_provider`, `$ai_latency`, `$ai_input_tokens`, `$ai_output_tokens`, `$ai_total_tokens`, `$ai_total_cost_usd` (optional), `$ai_is_error` (only on failure), `route` (static API tag). No prompt or completion text. |
| `$exception` | Unhandled server rejection or exception from `instrumentation.node.ts`: safe error type, value `Redacted (<hook>)`, and up to 30 app-relative first-party frames. No `node_modules` or Node internals. |

## Identity

- The browser SDK never calls `identify` or `alias`. Person profiles stay disabled.
- Visitor events carry `$posthog_cookieless`, `$cookieless_mode: true`, the original user agent and site host. The trusted address reaches PostHog through the proxy or named-event relay.
- PostHog estimates daily visitors. No account identity or persistent browser identifier enters this lane. Never join visitor identities across days.
- Statistics start by default. The site switch, an earlier No thanks, and Do Not Track stop all visitor transports.

## Imported pub lists

| Event | Properties |
| --- | --- |
| `pub_list_import_started` | `input_kind` (`pasted_text`) |
| `pub_list_import_matched` | `count_matched`, `count_ambiguous`, `count_unmatched` (integers, 0 to 40) |
| `pub_list_import_routed` | `stops` (integer, 3 to 6) |

The import funnel carries no pasted text, source URL, handle, venue ID or coordinates.
