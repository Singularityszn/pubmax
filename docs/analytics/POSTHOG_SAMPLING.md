# PostHog browser SDK features

Project: PostHog EU (pubmaxxing.com).

## Off: replay, heatmaps, surveys, identify and flags

- Session replay, heatmaps, surveys and feature flags are off in `posthogBrowserConfig` (`lib/posthogClient.ts`). The privacy page promises all of them are off.
- The browser SDK never calls `identify`. Every visitor event carries the cookieless sentinel. Person profiles are disabled. Old analytics identity storage and cookies are removed.
- `before_send` (`sanitizePosthogEvent`) keeps only `$pageview`, `$pageleave`, `$web_vitals`, `$exception` and the closed `map_load_timing` shape (`lib/mapLoadTimingEvent.ts`). It cannot see the `/flags` request, so flags stay off at the config level. It keeps `$lib_custom_api_host`, which PostHog's reverse-proxy health check reads.
- `$web_vitals` is the one field-vitals pipeline. There is no `web_vital` product event.
- The SDK sends the final `$pageleave` by beacon. An internal navigation carries the previous visit's measurements on the next explicit `$pageview`. The filter keeps UUID page identifiers, coarse paths, duration in seconds from 0 to 86,400, and scroll proportions from 0 to 1. It drops pixel positions and free text. Messages, Activity and profile pages retain coarse pageviews without engagement. Account settings, admin, sign-in, authentication and recovery pages are excluded. An excluded route interrupts previous-visit measurements. The [privacy notice](../../app/privacy/page.tsx) describes this collection.
- Every switch to on suppresses previous-visit measurements on the first pageview, whether queued or captured directly. Its final exit measures only the new visit. Later pageviews retain valid measurements while analytics stay enabled. Views replayed after the SDK loads omit measurements for earlier queued visits, which the SDK could not observe accurately. Regression cases: `__tests__/posthogSdkBoundary.test.ts` and `__tests__/posthogPageviews.test.ts`.
- Capture is batched (`request_batching: true`), so one `/ingest` request carries a page's pageview, vitals and any exception.
- Turning any of these on needs text masking, blocked message, admin and account surfaces, and a privacy page change in the same PR.
- Fence: `__tests__/posthogSdkBoundary.test.ts` drives the real SDK with a stubbed fetch and a server config that switches every feature on.

## Startup, attribution and late delivery

- The SDK and both Vercel scripts wait for the first map pin frame (or the existing 12-second readiness ceiling), or load plus idle elsewhere. Browsers without idle callbacks use a task fallback.
- An early hide attempts queued pageviews through a small cookieless beacon. A closed browser, blocked request or abrupt process exit can lose it. Pre-SDK engagement, vitals, crash reports and pending map timings can be lost.
- Five campaign labels (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`) stay in page memory. Values accept at most 100 letters, digits, dots, underscores or hyphens, starting with a letter or digit. SDK campaign saving stays off because it also reads advertising click IDs.
- Advertising click IDs, `utm_id`, browser language and time-zone properties are removed. No checked-in report uses language or time zone.
- [PostHog cookieless processing](https://github.com/PostHog/posthog/blob/master/nodejs/src/ingestion/common/cookieless/cookieless-manager.ts) hashes the event timestamp's calendar day, using the project timezone when the event timezone is absent. Retries retain their timestamp. An out-of-range day is dropped. A late retry does not join two days.
- [PostHog's data storage documentation](https://posthog.com/docs/privacy/data-storage) says cookieless events lose their address before GeoIP enrichment, so these events have no derived country or city. No project settings changed.

## Product events

- Named journeys use `trackEvent` → `/api/events` (closed registry in `lib/analyticsEvents.ts`).
- The relay sends `$lib: "pubmaxx-events-relay"`, `$posthog_cookieless`,
  `$cookieless_mode: true`, original user agent, site host and visitor address
  with a fresh timestamp. No browser session ID is forwarded. Both transports
  use the same daily hash inputs. Schema 3 marks this daily identity contract.
  The off switch stops new measurements through public SDK controls and
  `before_send`. Already collected batches and retries may finish sending.
  Event outboxes stay in memory. No stored event survives into another visit.
- Event names for dashboards: `docs/analytics/POSTHOG_EVENT_NAMES.md`.

## Source maps

- Production builds ship no browser source maps. Browser exceptions carry first-party frames (`lib/posthog/exceptionFrames.ts`), so those frames stay minified until source maps are uploaded.
