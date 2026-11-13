# PostHog product event names

Authoritative registry and sanitization: `lib/analyticsEvents.ts`. This file is the dashboard index for firstmate funnels.

## Auth

| Event | Properties |
| --- | --- |
| `sign_in_initiated` | `provider` (`google`, `apple`, `microsoft`, `email`, `email_resume`, `handle_password`, `phone`) |
| `user_signed_up` | _(none)_ |
| `user_signed_in` | _(none)_ |
| `user_signed_out` | _(none)_ |

## Plan and crawl

| Event | Properties |
| --- | --- |
| `plan_started` | _(none)_ |
| `plan_one_tap` | `outcome` (`remembered`, `located`, `no-location`, `out-of-range`) |
| `stop_added` | `surface` (`map`, `plan`, `round`) |
| `crawl_locked` | `stops` (integer 1–10) |
| `route_opened` | `surface` (`map`, `plan`) |

## Pub and Pal

| Event | Properties |
| --- | --- |
| `pub_viewed` | `layer` (`curated`, `uk_base`) |
| `voice_started` | _(none)_ |
| `pal_quest_asked` | _(none)_ |
| `pal_quest_stamped` | _(none)_ |
| `pal_passport_viewed` | _(none)_ |
| `pal_lead_started` | _(none)_ |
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
| `$exception` | Redacted messages, no stacks |
| `map_load_timing` | One per map visit: time-to-pins milestones, outcome (`painted`, `timeout`, `abandoned`), cold/warm, device class and `priced_venue_count`. Shape and saved p99 query: `docs/analytics/MAP_LOAD_TIMING.md` |
| `$snapshot` | Map replay frames for a sampled session on `/map` or `/map/[city]` only. Masked, coarse URL. See `docs/analytics/POSTHOG_SAMPLING.md` |

## Server capture (no reader behind it)

| Event | Properties |
| --- | --- |
| `$ai_generation` | `$ai_model`, `$ai_provider`, `$ai_latency` (seconds), `$ai_input_tokens`, `$ai_cache_read_input_tokens` and `$ai_cache_creation_input_tokens` (Anthropic, kept out of the input count), `$ai_output_tokens`, `$ai_total_tokens`, `$ai_total_cost_usd` (only when a provider reports one; the Claude API does not, so PostHog prices each call from the model and the token counts), `$ai_is_error` (only on failure), `route` (static API tag: `api/pub-pal/chat`, `api/ask`, `api/bill-checks`, `api/board-reads`, ...). No prompt, completion, image or person data. |
| `cron_run` | One per real scheduled run (`lib/cronRun.ts`): `job` (the `/api/cron` segment), `outcome` (`success`, `failure`), `http_status`, `duration_ms`. A failure is a throw, a 5xx or a JSON `ok: false`. A refused request (401, 403) sends nothing. |
| `$exception` | Unhandled server rejection or exception from `instrumentation.node.ts`: safe error type only, value `Redacted (<hook>)`. |

## Identity

- The browser SDK never calls `identify`. Every browser event carries the consented `anon_` device id only, signed in or not.
- Sign-in and sign-out do not touch the PostHog person. A later opt-in after an opt-out calls `reset` and resumes the new anonymous device id.

## Imported pub lists

| Event | Properties |
| --- | --- |
| `pub_list_import_started` | `input_kind` (`pasted_text`) |
| `pub_list_import_matched` | `count_matched`, `count_ambiguous`, `count_unmatched` (integers, 0 to 40) |
| `pub_list_import_routed` | `stops` (integer, 3 to 6) |

The import funnel carries no pasted text, source URL, handle, venue ID or coordinates.
