# Production cron plane - owner runbook

Vercel Cron keeps live data fresh and drains the Social text moderation queues.
Freshness jobs cover weather, all bounded What's-On lanes, Night Signal
candidates, and a rotating UK city pub-enrichment sweep. No job fabricates data
or reports false success.

Area news is a committed research snapshot, not a Vercel cron lane. The
[area-news refresh runbook](./AREA_NEWS_REFRESH_RUNBOOK.md) owns its local
refresh procedure, provider access, validation, and archive rules.

> **Vercel owns server-safe scheduled work.** File-producing acquisition runs through
> the Mac's local launchd scheduler and review PRs; see
> [`LOCAL_REFRESH_SCHEDULER.md`](./LOCAL_REFRESH_SCHEDULER.md).
> `.github/workflows/events-refresh.yml` is a `workflow_dispatch`-only recovery path;
> [`CI_RUNBOOK.md`](./CI_RUNBOOK.md#scheduled-work-split) owns the GitHub side. Do not
> add a `.github/workflows/*` schedule without the captain's decision.

---

## What runs, when

Vercel Cron invokes each route with `Authorization: Bearer $CRON_SECRET`. Crons
run on **production deployments only**. Schedules are **UTC** (Vercel Cron has no
DST awareness); the London mapping is spelled out because `vercel.json` is strict
JSON and cannot carry inline comments.
`__tests__/cronRunbookTable.test.ts` holds each row's route and schedules to
`vercel.json` and its maxDuration to the route file, so change a schedule here
in the same commit.

| Route | Schedule (UTC) | London (BST / GMT) | Purpose | maxDuration |
|---|---|---|---|---|
| `GET /api/cron/refresh-weather` | `0 */6 * * *` | 01:00·07:00·13:00·19:00 / 00:00·06:00·12:00·18:00 | Fetch Open-Meteo for every night area → durable `weather_snapshots` store | 60s |
| `GET /api/cron/refresh-whats-on` | `30 5 * * *` and `0 15 * * *` | **06:30** and **16:00** / 05:30 and 15:00 | Refresh `whats_on_listings` through the [bounded lanes and official events](#which-keys-enable-each-job). Readers prefer eligible durable rows and fall back to eligible bundled rows | 60s |
| `GET /api/cron/freshness-audit` | `30 6 * * *` | 07:30 / 06:30 | Read the freshness spine and report stale feeds and unresolvable feeds separately. See [failure posture](#failure-posture-never-fake-success) for alert delivery. | 30s |
| `GET /api/cron/refresh-night-signals` | `15 5 * * *` | 06:15 / 05:15 | Exa sweep for PENDING Night Signal candidates + freshness stamp — never publishes; human review still gates the feed | 60s |
| `GET /api/cron/moderate-social-posts` | `*/10 * * * *` | Every 10 minutes | Clean up Social stories, then claim and moderate up to 20 queued Social posts | 30s |
| `GET /api/cron/moderate-social-interactions` | `*/10 * * * *` | Every 10 minutes | Claim and moderate up to 20 queued comments or quote posts; see [Social moderation outcomes](../README.md#features) | 30s |
| `GET /api/cron/enrich-city-pubs` | `15 3 * * *` | 04:15 / 03:15 | Rotating official-page discovery for the night's primary UK city (`lib/searchProvider.server.ts` selects Exa or Tavily; `lib/tavilyPubEnrichment.server.ts` owns rotation, caps, and Bristol spillover) - structured observations to logs only; a function cannot commit repository files | 120s |
| `GET /api/cron/reconcile-price-trust` | `*/10 * * * *` | Every 10 minutes | Retry queued price-trust events and account credits, then await the [price-alert scan and retries](WEB_PUSH.md#price-alerts). Pending work and delivery failures affect the response | 30s |
| `GET /api/cron/purge-social-media` | `20 4 * * *` | 05:20 / 04:20 | Delete up to 50 detached Social photos and up to 50 orphaned uploads; skips while `PUBMAX_SOCIAL_FRIENDS_LAUNCH` keeps Social rolled back | 30s |
| `GET /api/cron/expire-see-again` | `35 4 * * *` | 05:35 / 04:35 | Delete expired See Again entries and alert operations if cleanup fails | 30s |
| `GET /api/cron/payday-pint` | `0 9 * * 5` | Friday 10:00 / Friday 09:00 | Prepare and send the weekly payday pint email only when its delivery flags and sender settings are configured | 300s |
| `GET /api/cron/step-out-nudge` | `0 16 * * 4` | Thursday 17:00 / Thursday 16:00 | Send the weekly Step Out push to opted-in subscribers who are owed one, at most one a week per subscription | 60s |
| `GET /api/cron/cheap-pint-ping` | `0 16,17 * * 1-5` | Weekdays 17:00·18:00 / weekdays 16:00·17:00 | Send the one-time cheap-pint push to opted-in accounts with a grounded listed price. Two UTC runs cover both halves of the year: the route sends only in the 17:00 London hour, so the 18:00 BST and 16:00 GMT runs skip | 60s |
| `GET /api/cron/harvest-refresh` | `0 5 * * 1` | Monday 06:00 / Monday 05:00 | Weekly first-party London harvest under `HARVEST_CRON_REQUEST_BUDGET`; the run report goes to logs only, because `npm run harvest:run` owns the durable files. Without `FIRECRAWL_API_KEY` every source is skipped | 300s |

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
   - **Until they land, local and Preview stores fail soft to process-memory;**
     deployed Production writes fail closed and the read side falls back to the
     committed `public/data/weather/latest.json` and `public/data/whats_on/*`
     files. Weather and all successful What's-On lanes become durable the moment
     the tables exist.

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
| What's-On — events vertical | Ticketmaster / Skiddle | `TICKETMASTER_API_KEY`, `SKIDDLE_API_KEY` | Cron persists live rows to `whats_on_listings`. Without an official provider key, that event lane is skipped while bounded lanes can still refresh. Skiddle also needs **written commercial approval** (email dev@skiddle.com) and `SKIDDLE_BRAND_ASSET_PRESENT`. |
| **Night Signals — candidates** | Exa | `EXA_API_KEY` | Cron logs the absent key and no-op skips; candidates stay wherever the last sweep left them. |
| **Social text moderation** | OpenAI | `OPENAI_API_KEY` | See [failure posture](#failure-posture-never-fake-success) for missing-key responses, held content and production diagnostics. |
| **UK city pub enrichment** | Exa through Vercel AI Gateway, with Tavily fallback (discovery only - never provenance; see `data/price_sources.json`) | `SEARCH_PROVIDER`, `AI_GATEWAY_API_KEY` or automatic Vercel OIDC, `SEARCH_GATEWAY_MAX_CALLS`, `TAVILY_API_KEY` | Defaults to Exa. Missing Gateway credentials or a failed Gateway request fall back loudly when Tavily is configured. Explicit Tavily selection requires `TAVILY_API_KEY` and does not use Exa. When the selection has no configured provider or fallback, the cron is an honest no-op. Set server-only values as Vercel secrets. |

Provider-key failures follow the table above. A missing key never produces fake
success.

---

## Human review boundaries

Vercel owns machine scheduling, not publication. Price publication stays a
manual reviewed path because a read-only serverless filesystem cannot rewrite
`public/data/price_updates/latest.json`. Vercel `refresh-prices` scheduling was
retired because its in-function parsers returned no rows. While those Vercel
parsers stay stubbed, its served envelope stays empty and its `generatedAt`
names the bundled pint collection day (2026-07-03), not a fresher-looking date
with no rows behind it. The served file is registered **episodic** with no
machine staleness budget, like reviewed `night_signals`, so the freshness audit
reads `untracked` rather than `stale` until a human publishes through
`scripts/refresh_prices.mjs`.

Night Signal candidate ingestion is separately machine-scheduled. It never
publishes: the sweep may write only PENDING rows, and a person is the only thing
that advances one. For that reason the reviewed feed is registered as episodic
and has no machine staleness budget.

### Reviewing Night Signal candidates

The sweep stores each candidate in `public.night_signal_claims` (migration 0034)
as `review_state = 'pending'`, and its own lease and retry state in
`public.night_signal_ingest_checkpoint` (migration 0146). The moderator door is
`/api/admin/night-signals`, gated by the same `ADMIN_TOKEN` credential as every
other `/api/admin` route. It replaces the git-PR staging flow of
`scripts/ingest_night_signal_candidates.mjs`, which a serverless function cannot
run.

Read the queue, then advance one candidate:

```bash
# What is waiting, plus the sweep's deferred and terminal queries.
curl -s -H "x-admin-token: $ADMIN_TOKEN" \
  https://pubmaxxing.com/api/admin/night-signals?status=pending | jq

# Approve one. `authority` is operations (default) or editorial.
curl -s -X POST -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"action":"approve","id":"<candidate id>","authority":"editorial"}' \
  https://pubmaxxing.com/api/admin/night-signals | jq

# Or refuse it. Neither decision can be taken twice: the second answers 409.
curl -s -X POST -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"action":"reject","id":"<candidate id>"}' \
  https://pubmaxxing.com/api/admin/night-signals | jq

# A query the attempt cap refused is requeued here, and only here.
curl -s -X POST -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"action":"requeue"}' https://pubmaxxing.com/api/admin/night-signals | jq
```

Four things the door will refuse, each with its own code: an unknown candidate
(`404 NOT_FOUND`), a second decision (`409 ALREADY_REVIEWED`, naming the
standing one), a candidate whose own `expiresAt` has passed
(`422 CANDIDATE_EXPIRED`, because approving it would publish nothing), and
`authority: "automated"` (`400 INVALID_REQUEST`, because this door exists to
record that a person decided).

An approved, in-window candidate joins `GET /api/night-signals` beside the
committed snapshot. The policy lives in `lib/nightSignalReview.ts`; the store is
`lib/nightSignalStore.server.ts`.

Snapshot push delivery is a separate authenticated action. The
[push runbook](WEB_PUSH.md#night-signal-broadcasts) owns its command and outcome rules.

---

## Why full harvest is still out of the function

The **full** generic What's-On ingest still cannot run inside a serverless cron:

- **Broader harvest** (sport / quiz / deals / music) is aggregated by
  `scripts/refresh_whats_on.mjs` **from pre-scraped agent outputs on disk**.
  There is no general scraper agent inside a Vercel function, and the output is
  a committed file the **read-only serverless filesystem cannot write**.
- The cron runs bounded replacements for those lanes and writes the rows to
  `whats_on_listings`. Quiz reads Question One's venue directory as JSON under
  the `questionone-quiz-venues` row in `lib/harvest/sourceRegistry.ts`.
  The cron and the bundled-pack command share
  [`questionOneDirectory.mjs`](../scripts/whatson/questionOneDirectory.mjs),
  which owns pagination and the page limit. A failed or over-limit read keeps
  the stored quiz rows. Music uses first-party definitions and bundled venue
  inputs. Sport joins live fixtures to bundled venue attributes.
  [`openFootballFixtures.ts`](../lib/sport/openFootballFixtures.ts) supplies
  keyless Premier League fixtures through the registered GitHub API source.
  [`liveFixtures.ts`](../lib/sport/liveFixtures.ts) supplies football-data.org fixtures
  when its optional [key](../.env.example) is set.
  TheSportsDB is not fetched, and its stored and bundled sport rows are excluded from serving.
  Overlapping matches are deduplicated before pub expansion, with licensed
  fixture attribution retained first.

  OpenFootball reads the latest file-change commit and fetches that exact revision.
  Unverifiable, future-dated or expired source updates produce no fixtures.
  Its rows retain the source-update date rather than the cron time.
  [`OPEN_FOOTBALL_SOURCE_MAX_AGE_MS`](../lib/whatsOn.ts) controls source expiry
  during loading and serving. Completed and Saturday blackout matches are excluded.
  The sport grace period keeps eligible ongoing matches in the refresh window.
  A failed football-data.org competition read rejects that loader when no competition returns usable fixtures.
  If a fixture loader fails and the combined result is empty, stored sport rows remain unchanged.
  If both loaders succeed with no fixtures, the refresh clears stored sport rows.
  The [bounded-lane contract](#which-keys-enable-each-job) owns deal handling.
- The GitHub events-refresh workflow writes the same committed file. Keep it
  in the tree so it can resume when Actions billing returns. It is not the
  live path; Vercel Cron is the reliable refresh path.

The events vertical **does** run in this function: Ticketmaster and Skiddle
already have an in-function provider (`lib/events/liveProvider.ts`). The cron
writes those rows to `whats_on_listings` (migration `0119`). Readers prefer
that store and fall back to bundled `public/data/whats_on` files. The cron does
not stamp combined `feed_freshness`; each durable row carries its own observed
time.

Broader harvested inputs still need disk agents. Local launchd acquisition is
documented in [`LOCAL_REFRESH_SCHEDULER.md`](./LOCAL_REFRESH_SCHEDULER.md).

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
  `[cron:refresh-weather]`, `[cron:refresh-whats-on]`, `[cron:freshness-audit]`,
  `[cron:refresh-night-signals]`, `[cron:enrich-city-pubs]`.
  - Weather success: `wrote N observations at <iso> (skipped M)`.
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
  - Night Signals success: `swept N pending candidate(s) at <iso>`.
  - Social moderation success: each moderation route reports `processed`,
    `approved`, `needsReview`, `retried`, and `terminalErrors` counts.
  - City enrichment success: a `[city-enrichment]` JSON line with
    `primaryCity`, per-city `cityRuns`, cursor, selected provider,
    queries/credits spent, Gateway calls, Gateway model, estimated tokens,
    matched pubs, and extracted prices. The HTTP body mirrors `primaryCity` and
    `cityRuns`. On Bristol rotation nights the route may answer `200 { ok: true
    }` even when Bristol's own run failed, as long as spillover cities
    enriched. The Gateway fields are the per-run spend record. Exa search calls
    through AI Gateway are free through 31 August 2026, but `openai/gpt-5-nano`
    model tokens are still billed. The call guard stops before a run exceeds
    `SEARCH_GATEWAY_MAX_CALLS`.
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
- With Supabase configured, a normal `moderate-social-posts` request without an
  `action` first removes up to 100 eligible stories' storage objects, then their rows.
  Stories qualify after 24 hours, or after ten minutes if deleted or their author
  is missing or tombstoned. This cleanup runs even during Social rollback or
  without a moderation key. A failure logs `social_stories.cleanup_failed` and
  does not stop post moderation. The response does not certify successful cleanup.
- Social moderation provider failures keep posts, comments, and quotes held.
  Retryable failures use bounded backoff; terminal failures require an
  authenticated requeue action.
- Missing `OPENAI_API_KEY` makes the posts cron claim up to 20 queued jobs
  for human review. Successfully processed posts receive `needs_review`, never
  automatic approval. Extra photos stay pending, and the response reports
  `extraPhotos: null`. The cron logs one `social_posts.moderation_unconfigured`
  warning and still inspects the backlog after the drain. Its findings still
  alert under the [alert policy](rules/lib-observability.md#an-alert-leaves-the-process-through-one-webhook-and-unset-is-silent).
  A store failure returns **503 `UNAVAILABLE`**, with the cause logged.
- Missing `OPENAI_API_KEY` makes the interactions cron return
  **`200 { skipped: "openai_not_configured" }`** before claiming any queued job.
  It logs one `social_interactions.moderation_unconfigured` warning.
  Comments and quotes stay held. An absent key is a configuration fact, not a
  failed drain.
  Configure the provider key and alert destination before release. Inspect the
  backlog, then use the authenticated drain and terminal-requeue actions.
  A `200` skipped response does not prove that moderation processed content.
- A drain that claimed nothing names why, and the two crons word it apart
  because only one of them can tell. The posts cron answers **`200 { skipped:
  "queue_empty" }`** and only when the backlog read agrees `pending` is 0. The
  interactions cron has no backlog inspector, so it answers **`200 { skipped:
  "no_jobs_claimed" }`**: nothing was leased, which covers an empty queue and
  jobs held in backoff or out of retries alike. Neither word may be read as
  "there is nothing to review".
- City enrichment provider failure on a **non-Bristol primary night** →
  **`502 PROVIDER_UNAVAILABLE`** with a `[city-enrichment][ALERT]` log; any
  partial batch already processed is logged as a `[partial]` line (progress
  observations stream per pub, so a mid-batch failure never loses what was
  found).
- City enrichment on a **Bristol primary night** splits the nightly
  `SEARCH_CRON_QUERY_CAP` (10): Bristol runs under `BRISTOL_CRON_QUERY_CAP`
  (8) and `BRISTOL_CRON_WALL_MS` (45s), then spillover cities share the
  remaining budget. A Bristol timeout or upstream 504 is isolated to that
  city's `cityRuns` entry; spillover cities still enrich and the route stays
  **`200 { ok: true }`** without an `[ALERT]`. One city failure stays one city.

---

## City enrichment: the retry queue

A venue whose search fails is not lost and not retried for ever. It is
recorded in the checkpoint's `deferred` list, owed at most
`MAX_VENUE_ATTEMPTS` (3) attempts with bounded backoff, and then moved to
`terminal`, which is a refusal recorded **with a way back**. So a deferred
venue always ends one of two ways: it is read and leaves both lists, or it is
refused by name and waits for an operator. Neither outcome publishes anything.
This cron's only output is its log, and the response says `published: 0`.

The backoff steps are 30 minutes, 6 hours and 24 hours
(`VENUE_RETRY_BACKOFF_MS`), each with up to `VENUE_RETRY_JITTER_RATIO` (25%)
taken **off** it, derived from the venue's own id. Every venue one failed batch
defers is stamped at the same instant, so without that they would share one
retry time, come due together and be re-asked together against whatever was
still down. Jitter only ever makes a retry earlier, so no venue waits longer
than the table says.

### Reading the queue age

`deferred: 3` reads exactly the same whether the queue drains nightly or has
been stuck since the first outage, and only the second is a fault. The **queue
age** is the figure that tells them apart: how long the oldest owed retry has
been owed, measured from its **first** failure, so a venue retried and
re-failed every night never looks new.

```bash
curl -sS -H "Authorization: Bearer $ADMIN_TOKEN" \
  https://<prod-domain>/api/admin/city-enrichment | jq '{
    durable, expectedDurable, citiesWithAgedQueue,
    cities: [.cities[] | {city, deferred, terminal, queueAgeMs, queueAgeAlert}]
  }'
```

The nightly response carries the same per-city figures under `checkpoints[]`,
and the run logs `[city-enrichment][ALERT] deferred-queue-not-draining` once
the oldest owed retry passes `DEFERRED_QUEUE_AGE_ALERT_MS` (72 hours). That
threshold is three nights: a venue that fails just after a run waits about a
day for the next one whatever its 30-minute backoff says, so attempt 2 lands
near 24 h and attempt 3 near 48 h. Anything still deferred at 72 h has missed
a whole extra night, and the retry lane rather than the venue is the finding.

### `durable` and `expectedDurable`

Two fields, and **the pair disagreeing is itself the alarm**. `expectedDurable`
is what the credentials promise; `durable` is where the reads and writes really
landed. They part company when migration 0142 has not been applied: the store
falls back to process memory, every deferral is written to a map that dies with
the function instance, and the retry queue is fiction. The run says so once, as
`[city-enrichment][ALERT] checkpoint-not-durable`, and the remedy is in the
line. Never read `durable: true` off the presence of Supabase keys.

`checkpointDurable` in the cron response is **tri-state**: `null` means no city
wrote a checkpoint this run (every one declined to spend), which is not the
same answer as memory and is never flattened into `false`.

### Putting a refused venue back

`terminal` is the operator's queue. Every refusal is logged by name on both
exits, success and failure alike, with this path beside it:

```bash
# every refused venue in the city
curl -sS -X POST -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"action":"requeue","city":"edinburgh"}' \
  https://<prod-domain>/api/admin/city-enrichment | jq

# or name them
curl -sS -X POST -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"action":"requeue","city":"edinburgh","osmIds":["node/33179113"]}' \
  https://<prod-domain>/api/admin/city-enrichment | jq
```

Each named venue returns to `deferred` due immediately with its attempt count
reset. A city that has refused nothing answers `{ ok: true, requeued: [] }`,
a no-op rather than an error. A write that could not run answers **`503
CHECKPOINT_UNAVAILABLE`** rather than reporting a requeue that never happened.

### Two things a 502 here does not mean

- **It does not mean work was lost.** The checkpoint is committed before the
  refusal is raised, so the cursor, the deferrals and the run record are all on
  disk. The `[city-enrichment][checkpoint]` line prints them.
- **It does not mean the venues were skipped.** A run refuses when it read
  *none* of the venues it asked about, which is a provider outage; every venue
  it asked about is in `deferred` and owed its retry. A run that read some and
  failed on others answers `200`.

A failure that is about **us** (an exhausted provider budget, an absent
credential, the run's own deadline) never spends a venue's attempts, because
the search was never really put. Those venues keep their place in the queue and
the cursor does not pass them either.
