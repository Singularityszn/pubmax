# Production cron plane - owner runbook

Vercel Cron keeps live data fresh and removes expired Social media.
Freshness jobs cover weather and all bounded What's-On lanes. No job fabricates data or reports false success.

Area news is a committed research snapshot, not a Vercel cron lane. The
[area-news refresh runbook](./AREA_NEWS_REFRESH_RUNBOOK.md) owns its local
refresh procedure, provider access, validation, and archive rules.

> **Vercel owns server-safe scheduled work.** File-producing acquisition is run by
> hand and lands through review PRs.
> [`CI_RUNBOOK.md`](./CI_RUNBOOK.md#scheduled-work-split) owns the GitHub side. Do not
> add a `.github/workflows/*` schedule without the captain's decision.

---

## What runs, when

Vercel Cron invokes each route with `Authorization: Bearer $CRON_SECRET`. Crons
run on **production deployments only**. Schedules are **UTC** (Vercel Cron has no
DST awareness); the London mapping is spelled out because `vercel.json` is strict
JSON and cannot carry inline comments.
Change a schedule here in the same commit as `vercel.json`. Check each route's
maxDuration against its route file.

| Route | Schedule (UTC) | London (BST / GMT) | Purpose | maxDuration |
|---|---|---|---|---|
| `GET /api/cron/refresh-weather` | `0 */6 * * *` | 01:00·07:00·13:00·19:00 / 00:00·06:00·12:00·18:00 | Fetch London observations into `weather_snapshots` and seven-day forecasts into the regional Runtime Cache | 60s |
| `GET /api/cron/refresh-whats-on` | `30 5 * * *` and `0 15 * * *` | **06:30** and **16:00** / 05:30 and 15:00 | Refresh `whats_on_listings` through the [bounded lanes and official events](#which-keys-enable-each-job). Readers prefer eligible durable rows and fall back to eligible bundled rows | 300s |
| `GET /api/cron/freshness-audit` | `30 6 * * *` | 07:30 / 06:30 | Read the freshness spine and report stale feeds and unresolvable feeds separately. See [failure posture](#failure-posture-never-fake-success) for alert delivery. | 30s |
| `GET /api/cron/reconcile-price-trust` | `*/10 * * * *` | Every 10 minutes | Retry queued price-trust events and account credits, then await the [price-alert scan and retries](WEB_PUSH.md#price-alerts). Pending work and delivery failures affect the response | 30s |
| `GET /api/cron/purge-social-media` | `*/10 * * * *` | Every 10 minutes | Remove expired stories, unused video uploads and orphaned or detached photos | 30s |
| `GET /api/cron/expire-see-again` | `35 4 * * *` | 05:35 / 04:35 | Delete expired See Again entries and alert operations if cleanup fails | 30s |
| `GET /api/cron/step-out-nudge` | `0 16 * * 4` | Thursday 17:00 / Thursday 16:00 | Send the weekly Step Out push to opted-in subscribers who are owed one, at most one a week per subscription | 60s |
| `GET /api/cron/cheap-pint-ping` | `0 16,17 * * 1-5` | Weekdays 17:00·18:00 / weekdays 16:00·17:00 | Send the one-time cheap-pint push to opted-in accounts with a grounded listed price. Two UTC runs cover both halves of the year: the route sends only in the 17:00 London hour, so the 18:00 BST and 16:00 GMT runs skip | 60s |

The pg_cron job `pubmax-purge-pub-pal-tool-turns` (migration 0202) deletes expired
Pub Pal tool turns (`pub_pal_tool_turns`) in the database every minute.
Check its runs in `cron.job_run_details`, using the `jobid` from `cron.job`.
The Vercel purge route and its schedule are retired. Without pg_cron, no
scheduled purge replaces them.

Before rolling back 0202, restore a working purge route and its Vercel schedule,
or provide another scheduled purge. Confirm that the replacement deletes expired
rows. Reads reject expired turns, but they do not delete durable rows.

The What's-On refresh runs **twice a day**. The morning run, `30 5 * * *`
(06:30 BST, 05:30 GMT), is the baseline: it writes each bounded lane to
`whats_on_listings` before London is awake, so refreshed rows are available
from first light in both halves of the year. The afternoon run, `0 15 * * *`
(16:00 BST, 15:00 GMT), catches what pubs post the day before or on the day
itself, and lands just before the evening read. Each run replaces a lane only
when that lane succeeds, so a failed afternoon lane leaves the morning rows in
place. Neither run stamps combined `feed_freshness`; the store rows carry their
own observation times and bundled files remain the fallback.

---

## One-time setup checklist

1. **Set `CRON_SECRET`** on the Vercel project (Production, and Preview if you
   want to test there):
   - Generate a strong random value, e.g. `openssl rand -hex 32`.
   - `vercel env add CRON_SECRET production` (or via the dashboard →
     Settings → Environment Variables).
   - Vercel automatically attaches it as the `Authorization: Bearer` header on
     cron invocations. Each route **also** re-checks it (defence in depth), so a
     direct hit to `/api/cron/*` without the secret gets `401`. **If
     `CRON_SECRET` is unset in production the routes refuse to run** (`401
     CRON_NOT_CONFIGURED`) rather than exposing an unprotected mutating endpoint.

2. **Apply migration `0047`** (`supabase/migrations/20260721130000_0047_cron_freshness_plane.sql`)
   and **migration `0119`** (`supabase/migrations/20260824120000_0119_whats_on_listings.sql`):
   - `0047` is **additive-only**: two new tables (`weather_snapshots`,
     `feed_freshness`), RLS on, service-role only, no change to any existing
     object, no functions (so no `search_path` to pin).
   - `0119` is the same shape for `whats_on_listings` (service-role only).
   - Apply loudly via the Supabase MCP or `supabase db push`, then run the
     **advisor pass** (security + performance lints).
   - If a table is missing or cannot be read, writes fail and the read side
     falls back to the committed `public/data/weather/latest.json` and
     `public/data/whats_on/*` files.

3. **Confirm the existing Supabase env** is present (already required by the app):
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Local and Preview may run without
   them using process-memory only. Deployed Production requires them: otherwise
   the cron refuses the write and the read side serves the committed file.

---

## Which keys enable each job

| Job | Provider | Env key(s) | Behaviour without the key |
|---|---|---|---|
| **Weather** | Open-Meteo | **none** (keyless) | Always runs. No skip branch. |
| What's-On — bounded lanes | Question One, OpenFootball, existing first-party definitions and bundled venue inputs | Keyless baseline. Optional sport keys are in [`.env.example`](../.env.example). | Cron refreshes quiz, music, and sport into `whats_on_listings`. It clears stored deal rows because it reads no deal source. A failed lane leaves its prior rows unchanged. Broader Exa / Firecrawl harvest remains a separate recovery path. |
| What's-On — events vertical | Ticketmaster (the whole UK), Luma (keyless, public UK place pages under the `luma-discover` source row) | `TICKETMASTER_API_KEY` | Cron persists live rows to `whats_on_listings`, each under the city whose box holds it. Without an official provider key, that event lane is skipped while bounded lanes can still refresh. |

Provider-key failures follow the table above. A missing key never produces fake
success.

---

## Human review boundaries

Vercel owns machine scheduling, not publication. Price publication stays a
manual reviewed path because a read-only serverless filesystem cannot rewrite a
committed file.

The reviewed `night_signals` snapshot has no machine schedule. A person publishes
it with `scripts/refresh_night_signal_claims.mjs`, and plan generation reads the
committed `public/data/night_signals/latest.json`. For that reason the feed is
registered as episodic and has no machine staleness budget. There is no
candidate sweep and no review route.

---

## How the whats-on cron fills each lane

- The cron runs a bounded lane for each kind and writes the rows to
  `whats_on_listings`. The bundled `public/data/whats_on` files are the fallback. Quiz reads Question One's venue directory as JSON under
  the `questionone-quiz-venues` row in `lib/harvest/sourceRegistry.ts`.
  [`questionOneDirectory.mjs`](../scripts/whatson/questionOneDirectory.mjs)
  owns pagination and the page limit. A failed or over-limit read keeps
  the stored quiz rows. Music uses first-party definitions and bundled venue
  inputs. Each programme keeps the day a person last read it, and lapses 30 days later. Sport joins live fixtures to bundled venue attributes.
  [`openFootballFixtures.ts`](../lib/sport/openFootballFixtures.ts) supplies
  keyless Premier League fixtures through the registered GitHub API source.
  [`liveFixtures.ts`](../lib/sport/liveFixtures.ts) supplies football-data.org fixtures
  when its optional [key](../.env.example) is set.
  TheSportsDB is not fetched, and its stored and bundled sport rows are excluded from serving.
  With the key set, football-data.org alone answers for its leagues. OpenFootball is read only
  without a key, because it cannot say that a match is off.

  OpenFootball reads the latest file-change commit and fetches that exact revision.
  Unverifiable or future-dated source updates fail that loader.
  The file changes about once a quarter. An expired file is normal, so it gives
  no matches and logs a warning. It sends no alert. A round whose matches all
  share one kickoff has no published times yet, so it is skipped. A postponement after the last file change is not seen.
  Its rows retain the source-update date rather than the cron time.
  [`OPEN_FOOTBALL_SOURCE_MAX_AGE_MS`](../lib/whatsOn.ts) controls source expiry
  during loading and serving. Completed and Saturday blackout matches are excluded.
  The sport grace period keeps eligible ongoing matches in the refresh window.
  A league that could not be read keeps its stored matches. One unreadable match keeps only its own stored rows.
  A match that is finished, cancelled or postponed is removed in every case.
  A league that answers with no matches clears its stored rows.
  The [bounded-lane contract](#which-keys-enable-each-job) owns deal handling.

Every lane covers today and the next seven nights. A weekly quiz or residency is
stored once for each date in that range. The cron answer lists each source that
failed in `failed`. The cron logs the reasons at error level and sends the source
names through [`alertSink.ts`](../lib/alertSink.ts). A failed source keeps its old rows.

The events vertical runs in this function too. Ticketmaster
(`lib/events/ticketmasterUk.server.ts`) and Luma
(`lib/events/luma.server.ts`) each have an in-function reader. The cron
writes those rows to `whats_on_listings` (migration `0119`). Readers prefer
that store and fall back to bundled `public/data/whats_on` files. The cron does
not stamp combined `feed_freshness`; each durable row carries its own observed
time.

---

## TfL disruption needs NO cron

`lib/tflDisruption.ts` (route `/api/tfl-disruption`) is **live-per-request with a
5-minute server-side revalidate** (Next data cache). It fetches TfL Line Status,
filters to material disruptions overlapping tonight, and renders nothing when
clear. There is **no disk artifact to age** and nothing to schedule — a cron
would only duplicate the live path. Same for `/api/last-train` and friends
(keyless, live). Do not add a cron for these.

---

## Verifying a cron ran

- **Vercel dashboard → Project → Cron Jobs**: each job lists its last run,
  status, and duration. A `200` with `{ ok: true, ... }` body is success.
- **Logs**: filter Runtime Logs for the tags
  `[cron:refresh-weather]`, `[cron:refresh-whats-on]`, `[cron:freshness-audit]`.
  - Check both weather counts. Expect 20 observations and 20 weekly forecasts per run.
    An incomplete week logs a warning. Check the next six-hour run for recovery.
    A missing area keeps its previous forecast for up to 24 hours from the original fetch.
    A cache miss or a gap in coverage leaves a scheduled Plan without weather.
    The freshness endpoint measures observations only.
  - What's-On success: `persisted N rows at <iso>` with per-kind counts in
    the response.
  - Audit: `all tracked feeds within budget.`, or one or both of two DIFFERENT
    alerts. `N feed(s) breaching freshness budget` means the data is old and a
    refresh job owes us a run. `N feed(s) whose age could not be determined`
    means the audit could not read the artifact at all and says nothing about
    whether the data is good; each line names the artifact and how it failed.
    A run of unresolvable feeds usually means the function shipped without its
    data files, so check `outputFileTracingIncludes` in `next.config.mjs` before
    suspecting the feeds.
- **Manual trigger** (with the secret):
  ```bash
  curl -sS -H "Authorization: Bearer $CRON_SECRET" \
    https://<prod-domain>/api/cron/refresh-weather | jq
  ```
  Without the header (or with a wrong secret) you get `401` — that is the gate
  working.
- **End-to-end**: after a weather run, `GET /api/freshness` should show the
  `weather` dataset's `observedAt` advance to the store stamp (not the committed
  file's), and `/api/tonight-conditions` serves the fresher reading store-first.

---

## Failure posture (never fake success)

- Weather provider total outage → **`502`**, nothing written.
- Weather payload fails the contract per area → that area is **skipped** and
  reported in `skipped[]`; the surviving areas are still written.
- Durable weather write hard-fails → **`503 STORE_UNAVAILABLE`**, nothing faked.
- What's-On official-provider refresh fails → **`200`** with `ok:false`,
  `providers`, `stamped:false`, and `observedAt:null`; that provider's prior
  rows remain unchanged, while successful bounded lanes may advance. If a later
  durable write fails after an earlier kind was replaced, `written` reports the
  rows already committed and `observedAt` reports that partial run; the route
  still keeps `stamped:false` because the whole refresh did not succeed.
- No official provider is configured → the event lane is skipped; bounded
  lanes may still produce an overall successful refresh.
- A bounded lane fails → its prior rows remain unchanged; other lanes may
  advance, and the combined response reports `ok:false`.
- A missing, unreadable or invalid freshness registry returns retryable
  **`503 UNAVAILABLE`**. The route dispatches a system alert through
  `lib/alertSink.ts` and reports that no feeds were checked.
  With a valid registry, a broken artifact returns that dataset's own `unknown`
  status, separate from stale evidence. `lib/freshnessNotify.ts` dispatches those
  findings. Both alert paths use `PUBMAX_ALERT_WEBHOOK_URL` when configured.
  An unset webhook sends nothing.
- The Social media cleanup cron removes up to 100 expired stories and their media.
  This also runs during Social rollback. When Social is open, the same cron
  sweeps video uploads and detached or orphaned photos. A failed story purge logs
  `social_stories.cleanup_failed` and returns 503 `UNAVAILABLE`. A failed photo
  or video-upload sweep also returns 503 `UNAVAILABLE`.
  Social checks photos during upload. The cron makes no moderation calls.

