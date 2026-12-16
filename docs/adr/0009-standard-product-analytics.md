# ADR 0009: Daily cookieless usage statistics

## Status

Accepted. The captain changed the analytics decision on 12 December 2026.
This replaces the earlier opt-in and persistent device identity contract.

## Decision

- Collection serves grouped statistics only. Never act on an individual.
- The browser uses `cookieless_mode: "always"` and `person_profiles: "never"`.
  No identify, alias, replay, autocapture, heatmaps, surveys or feature flags.
- Collection starts by default. The off switch on `/privacy` works signed out.
  The same switch appears in account settings. Do Not Track and a previous
  No thanks keep collection off across PostHog, named events and Vercel metrics.
- The UK statistical purposes exception replaces the opt-in popup. The notice
  names PostHog as our processor and explains collection and the off switch.
  Legitimate interests is the UK GDPR basis for grouped usage statistics.
- PostHog hashes calendar day, user agent, visitor address and site host.
  The visitor estimate changes daily. Never join visitors to accounts or
  across days. No analytics identity or event outbox persists in the browser.
  Remove the previous analytics identifiers, cookies and stored events.
- The browser sends `$posthog_cookieless` and `$cookieless_mode: true`.
  The closed browser filter retains `$raw_user_agent` and `$host`, and stamps
  `platform`: `web`, `ios` or `android`. It comes from the native bridge or
  the app's user agent marker. It is not an identity and is never stored.
  Both capture routes forward the trusted address as `X-Forwarded-For` and
  the bounded browser `User-Agent`. They exclude cookies and account headers.
  Asset requests receive neither visitor header.
- `/api/events` validates the closed event registry and sends the same sentinel,
  mode, user agent, host, platform and visitor address with a fresh server
  timestamp. A platform outside the closed set is replaced by the one the
  user agent shows.
  No raw address or user agent enters our analytics logs or database.
- posthog-js drops automated browsers. The paths that send without it drop
  them too: named events and the early-exit beacon check `navigator.webdriver`,
  and both capture routes refuse a user agent on PostHog's own bot list.
  Otherwise a bot counts as a visitor with product events and no pageview.
- The off switch and `before_send` stop new measurements. Already collected
  batches and retries may finish sending. Only public SDK APIs are used.
  PostHog hashes the original timestamp's day and drops out-of-range dates.
- PostHog and Vercel SDKs wait for the first map pin frame, or the existing
  map readiness ceiling. Other pages wait for load and idle. An early hide
  attempts a small cookieless pageview beacon without loading the SDK.
- An `$exception` keeps a safe error type and a redacted value, never the
  message. It carries up to 30 first-party frames: browser chunks under
  `/_next/static/` on the page origin, or server files under the app root as
  relative paths. A frame keeps file, function, line and column only.
- Only five bounded campaign labels enter page memory. Advertising click IDs,
  browser language and time zone are excluded. Cookieless processing removes
  addresses before GeoIP enrichment, so it supplies no country or city.
- Schema 3 marks this identity contract. Keep schema 2 device statistics separate.
- The existing PostHog project already has cookieless hashing and IP
  anonymisation enabled. This change makes no project settings changes.
- The organisation is on a paid plan with an event retention limit of up to
  7 years. The currently configured period is unconfirmed. Before deploy, the
  captain must set and confirm 1 year under Settings > Project > Product
  analytics > Events retention. The draft privacy sentence describes that
  intended period. Deletion can take longer. Never promise exact deletion.

## Consequences

Daily unique visitors are estimates. Shared network and browser combinations
can merge. A network change can count one person twice. Weekly visitor totals
count visitor-days, not weekly people or retention. Account DAU and WAU must
come from our database in separate work. No analytics identity can supply them.
