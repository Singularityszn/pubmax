# PostHog browser SDK features

Project: PostHog EU (pubmaxxing.com).

## Off: heatmaps, surveys, identify and the SDK flag request

- Heatmaps, surveys and the SDK's own feature-flag request are off in `posthogBrowserConfig` (`lib/posthogClient.ts`).
- The SDK loads the project's remote config from `/ingest/array/<token>/config.js`, which carries the token only. Replay cannot start without it. `advanced_disable_feature_flags` and `advanced_disable_feature_flags_on_first_load` keep the SDK from calling `/flags`, which would send person properties that `before_send` never sees.
- The browser SDK never calls `identify`. Every browser event carries the consented `anon_` device id only. A browser that a past release identified is reset to a fresh anonymous person when the SDK boots.
- `before_send` (`sanitizePosthogEvent`) keeps only `$pageview`, `$pageleave`, `$web_vitals`, `$exception`, the closed `map_load_timing` shape (`lib/mapLoadTimingEvent.ts`) and map replay `$snapshot` batches. It keeps `$lib_custom_api_host`, which PostHog's reverse-proxy health check reads.
- `$web_vitals` is the one field-vitals pipeline. There is no `web_vital` product event.
- The SDK sends the final `$pageleave` by beacon. An internal navigation carries the previous visit's measurements on the next explicit `$pageview`. The filter keeps UUID page identifiers, coarse paths, duration in seconds from 0 to 86,400, and scroll proportions from 0 to 1. It drops pixel positions and free text. Message, account (including `/activity`) and admin pages carry no engagement measurements. An excluded route interrupts previous-visit measurements. The [privacy notice](../../app/privacy/page.tsx) describes this collection.
- Every consent grant suppresses previous-visit measurements on the first pageview, whether queued or captured directly. Its final exit measures only the new visit. Later pageviews retain valid measurements within that consent period. Views replayed after the SDK loads omit measurements for earlier queued visits, which the SDK could not observe accurately. Regression cases: `__tests__/posthogSdkBoundary.test.ts` and `__tests__/posthogPageviews.test.ts`.
- Capture is batched (`request_batching: true`), so one `/ingest` request carries a page's pageview, vitals and any exception.
- Turning any of these on needs text masking, blocked message, admin and account surfaces, and a privacy page change in the same PR.
- Fence: `__tests__/posthogSdkBoundary.test.ts` drives the real SDK with a stubbed fetch and a server config that switches every feature on.

## Map replay

- Replay is off at boot. `syncMapReplay` (`lib/posthogClient.ts`) starts it on `/map` or `/map/[city]` for a sampled session and stops it on any other surface and on consent withdrawal. The rules live in `lib/posthog/posthogReplay.ts`.
- Sample: `MAP_REPLAY_SAMPLE_RATE` is 0.1. The session id decides it, so one session is one recording. The client rate wins over the project setting.
- Masking: every input and text node is masked. Images, video, audio, frames and the map canvas are blocked. Attributes other than layout and state are blanked. A replay URL keeps only the coarse map surface. Console log capture is off, and `before_send` drops console, network and custom frames, and any batch whose page is not the map.
- Volume: the free plan allows 5,000 recordings a month. At 0.1, 20,000 consented map sessions a month make about 2,000 recordings. Raise the rate only with a measured month of map sessions.

## Feature flags

- `readBrowserFlag` (`lib/featureFlags.ts`) and `readServerFlag` (`lib/featureFlags.server.ts`) read one boolean flag. Both share `lib/posthog/posthogFlags.ts`.
- A read sends only the project token and one distinct id: the consented `anon_` id in the browser, through `/ingest`, or the fixed `pubmaxx-server` id on the server. An account id is refused. No person properties or URL are sent.
- Without consent, under Do-Not-Track, without a token, or when PostHog fails, is slow, is quota limited or did not compute the flag, the read answers the caller's default.
- How to add and roll out a flag: `docs/SOFT_LAUNCH_RUNBOOK.md`, section Feature flags.

## Product events

- Named journeys use `trackEvent` → `/api/events` (closed registry in `lib/analyticsEvents.ts`).
- The relay stamps `$lib: "pubmaxx-events-relay"`, the browser SDK's `$session_id` (sent by the browser, UUIDv7-checked by the route) and a `$current_url` / `$pathname` built from the same coarse surface path, so a named event joins its session. It still carries no `$host`; `environment` is the filter. A session id minted on a clock up to 5 minutes ahead moves the event's timestamp up to the session start (PostHog drops an event dated before its session); further ahead, the session id is dropped. Server-originated events carry `$lib: "pubmaxx-server"`.
- Event names for dashboards: `docs/analytics/POSTHOG_EVENT_NAMES.md`.

## Source maps

- Production builds ship no browser source maps. Browser exceptions carry only a safe error type and a redacted value, so a map would deobfuscate nothing.
