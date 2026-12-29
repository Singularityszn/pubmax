# Performance budgets

Speed is the promise this product makes. A promise nobody counts is a wish, so
every budgeted route has a number, the number is tracked in the repository, and
CI refuses a change that goes past it.

- The ceilings and current route list: [`perf/route-budgets.json`](../perf/route-budgets.json)
- The pawl on the ratchet: [`scripts/check-budget-ratchet.mjs`](../scripts/check-budget-ratchet.mjs), which refuses a ceiling taken up against the base branch without a record
- The rules and the failure table: [`lib/performanceBudgets.ts`](../lib/performanceBudgets.ts)
- The measuring: [`e2e/performance-budget.spec.ts`](../e2e/performance-budget.spec.ts)
- The method every perf spec shares: [`e2e/helpers/perfMeasurement.ts`](../e2e/helpers/perfMeasurement.ts)
- The page weight gate: [`e2e/page-weight.spec.ts`](../e2e/page-weight.spec.ts), in the `Browser law pins` job of `ci.yml`. See "The page weight check".
- The full sweep: the `performance-budget` job in `.github/workflows/performance.yml`. The workflow is disabled. See "The full sweep is off".
- A failed sweep compares breached routes with the merge base on the same runner. [The disposable runner](../scripts/e2e/run-disposable-plan-auth.mjs) runs [the comparison](../scripts/perf-ab.mjs) before it removes the branch build. The sweep stays red. The comparison skips identical commits and preserves time for the evidence upload. See [the performance rules](../perf/AGENTS.md).
- The API gate: the `api-latency-budget` job in `.github/workflows/api-performance.yml` probes a successful main deployment

## What each metric means

| Metric | What it is | Why this one |
| --- | --- | --- |
| `serverRenderMs` | `responseStart - requestStart` on the document's own navigation entry | Over loopback there is no network in that figure, so it is the part of a production TTFB the code owns. |
| `jsDecodedKB` | Decoded bytes of every same-origin script the route asked for before it was interactive | Decoded, not transferred, because parse time is what a phone feels. |
| `requests` | Same-origin requests to the same point, the document included | A route can hold its bytes and still lose the night to a waterfall. |
| `lcpMs` | The largest contentful paint the SAME run observed, from a buffered `PerformanceObserver` | The three above are levers; this is the one a drinker feels, and a route can hold every lever and still paint late. |

## The page weight check

`e2e/page-weight.spec.ts` weighs every budgeted page. It runs in two places:

- **The gate.** With the browser law pins, so it is part of `CI check`: every
  merge group runs it, and a red result stops the merge.
- **The early warning.** In `speed-score.yml`, on a pull request that changes
  what a browser downloads. It weighs the build that workflow already makes,
  so a heavier page is red on the pull request before anyone queues it. The
  check is named "Page weight and speed score". That workflow is
  path-filtered, so it is not a required check. It has a build of the base
  beside it, so a failure there also names the script files that the pull
  request added or changed.

To see the figures on another branch, dispatch `ci.yml` on it, or run the check
locally:

```
npx playwright test e2e/page-weight.spec.ts --project=chromium
```

- **What it counts.** All the same-origin script a page downloads for itself:
  its own code and the analytics that start when the loaded page is idle
  (`lib/analyticsStartup.ts`). One load, no throttle, other origins refused. An
  account page is weighed signed in, with the sign-in doubles of the browser
  tests.
- **Why the figure repeats.** The check waits for the page's events and never
  for a clock. It waits for the load event, then for the
  `pubmax:analytics-ready` mark, then until the network is quiet, the page is
  idle and no script has arrived since the last look. A slow runner waits
  longer and reads the same figure.
- **No warm for a later page.** The check sets `navigator.connection.saveData`,
  so the app warms nothing for a page the reader has not asked for
  (`lib/mapWarmup.ts`, `lib/prefetchVenue.ts`). Those warms start on timers,
  and Chrome's own estimate of the connection drops on a busy runner. The check
  does not see a warm that grows.
- **The map.** The check serves a local style and one blank tile because it
  blocks external requests. It waits for the `pubmax:pins-visible` mark and
  checks the canvas is still visible after the page settles. It measures the
  app's scripts, excluding live tile traffic. It measures `/map` and
  `/map/london` separately. Each loads alone so that
  other pages do not delay its pins. The other pages load seven at once.
- **The destination must match.** For a measured link that redirects, `settledPath`
  gives the exact final path and query. Other measured pages must keep their URL.
  The guest routes `/pal` and `/pal/chat` measure the sign-in screen a visitor
  sees before joining. They do not cover the signed-in assistant.
- **The ready element is the settled screen.** After a page settles, the check
  looks for the row's `readySelector` again and fails if it is gone. A selector
  that matches a passing state, such as "Checking your account", makes the
  first wait a race.
- **Why not a time after the load event.** Analytics start on an idle callback.
  On a slow runner that came after a cut four seconds past the load event, and
  `/pal/chat` weighed 375 KB less than on a fast one.
- **Why not "before interactive".** The sweep stops its count at the later of
  the load event and the readiness gate. Pages start more script within about
  100 ms of that moment, so the cut is a race: one build gave `/social`
  1,396 KB on one load and 1,873 KB on the next, and `/map` 3,656 and 3,737.
- **The limit.** Each page row carries `weighedKB`, the figure the check
  recorded, and the page may not pass it. The `jsDecodedKB` ceiling does not
  move. A row with no `weighedKB` is held to its ceiling. The ceilings were
  measured with the old cut, which leaves out the script that starts just
  after it: analytics on every page, and the map engine on some. By the
  check's count every page is over its ceiling.
- **Over the limit fails.** Make the page lighter: load the new script after
  the first view (`next/dynamic` or `import()`), or do the work on the server.
  `weighedKB` only goes down. The failure names script files. To name the
  modules in one, analyse the build and search the export for the file. The
  route is the page's pattern, such as `/pubs/[id]`:

  ```
  NEXT_DIST_DIR=.next-analyze npx next analyze --output
  npx next analyze export --dist-dir .next-analyze --route "/about" | grep <file>
  ```
- **What the machine enforces, and what people enforce.** The machine: a page
  over its limit fails the check. A `weighedKB` or ceiling that rises, or a
  `weighedKB` added to a page that had none, fails `npm run gate:budget-ratchet`
  unless the row carries a `ceilingRaises` record. A raise with a record
  passes. The gate then prints it as a warning on the run and under "Budget exceptions" in the job summary, on the pull request and in the merge queue.
  People: a raise needs the captain's word. The gate cannot tell who wrote a
  record, so the reviewer of a run with that warning checks that he gave it.
- **A loose limit fails.** A limit more than 20 KB above its page is lowered in
  the same change. `PAGE_WEIGHT_RECORD=1` in front of the command above writes
  the measured figures to the file. The 20 KB is not for noise. It lets a small
  saving land without an edit to the budget file, and it is the most a page
  can grow back unseen.
- **A page with no row fails the ratchet gate.** `npm run gate:budget-ratchet`
  reads the page patterns from the `app` folder, so every pull request is
  checked and no build is needed. Only the measured destination counts.
  For example, `/borough/westminster` covers `/borough/[slug]`. A redirect
  check alone earns no coverage. The `unweighed` list in the budget file
  names the patterns that have no script measurement yet.
  It records a gap and is not a permission: the list comes down as rows are
  added. A pattern added to it passes with the same warning as a raise, so it
  needs the captain's word. A listed pattern that has a measurement, or is gone, fails.
- **A redirect row must redirect.** A row with `redirectsTo` is not weighed.
  The check asks for it without following redirects and fails unless it
  answers a redirect to that place. Replacing a script measurement with a
  redirect probe also triggers a warning, even if the destination has a row.
- **The script tags of the HTML are not the figure.** They miss what a page
  imports while it starts, and they include the `nomodule` polyfills that no
  current browser downloads.

A failed run prints one line for each finding: the page, its recorded weight,
its weight now, and what to do. On GitHub the lines are also error annotations
and a "Page weight" section of the job summary. Then it prints the table and
the script files of each failed page, largest first. The merge queue job has no build of the base, so only the pull
request check names the files that changed. Chunk names are content hashes, so
neither can name a module.

### The full sweep is off

`performance.yml` is disabled in the repository settings. Its `pubmax-mac` pool
has no registered runner. On a hosted `ubuntu-24.04` runner the sweep ran to the
end in 31 minutes on 13 December 2026 and failed: LCP samples of one page were
up to 454 per cent apart, and server time passed its 150 ms ceiling on three
pages. So LCP, request counts and server time have no gate in CI. The speed
score compares LCP with the base on a pull request ("The speed score").

Before the workflow runs again it needs a runner that repeats LCP, and LCP and
server-time ceilings measured on that runner. Its script count stays a race
("The page weight check"), so the page weight check owns script.

## Where the ceilings came from

[`perf/route-budgets.json`](../perf/route-budgets.json) owns the current ceilings.

`measurePerfRedirect` measures the 3xx response time as `serverRenderMs`.
The other metrics are one request, no script, and no paint. These values follow
from the redirect measurement method rather than a sampled page load.
See "A route that redirects is measured as a redirect".

The margin is not one number, because the four metrics do not behave alike.

| metric | seeded from | margin | why |
| --- | --- | --- | --- |
| `jsDecodedKB` | p75 of five samples | +15% | Identical across every sample of every route. A build ships what it ships. |
| `requests` | p75 of five samples | +15% | Same: stable to the request within a run. |
| `serverRenderMs` | p75 of five samples | +50%, floor 150 ms | Single-digit milliseconds on most routes, so a percentage alone is meaningless and the floor does the work. |
| `lcpMs` | the WORST sample any sweep has produced | +25% | See below. It is the noisy one, and it is not close. |

**Why LCP is seeded from the worst figure rather than a p75.** Within one run LCP
is tight - five samples of `/rounds` came back 176, 196, 172, 176, 180. The spread
is BETWEEN runs, and it is wide: measured across three full sweeps, `/tonight`
produced 660 ms and 192 ms, `/discover` 272 ms and 776 ms, `/out` 1064 ms and
532 ms. The worst between-sweep figure reached **3.17x** the same route's
within-run p75.

A ceiling seeded from one run's p75 would therefore rebuild the gate this whole
programme started by fixing: red on unchanged code, and an author pushed toward
the one move the law forbids. So every LCP ceiling covers the worst figure any
sweep has actually produced, plus a quarter. Every route has at least 25% headroom
against its own worst observation, except `/pal`, which simply keeps its existing
1500 ms - tighter than the rule would give it, and not raised to suit it.

Production RUM corroborates the lab figure independently: the consent-gated
PostHog browser SDK sends one `$web_vitals` event per page (CLS, FCP, INP, LCP)
on the coarse `$pathname` surface, through `/ingest` and `before_send`
(`lib/posthogClient.ts`). It is the one field-vitals pipeline; the separate
`web_vital` product event was removed because it double-counted every load.

## Which API reads may sit at the edge

A shared cache holds ONE answer for everybody, so only a route whose answer is
the same for everybody may ask for one. The bar is narrower than "is it
public": the body has to be a pure function of the request URL and the
deployment. A session, a caller's identity, a store read that can change
between two requests, or a URL that can carry the viewer's own coordinates all
disqualify it.

`/api/auth/providers` is a named exception, by the captain's ruling of
2026-10-03. Its body is a store read, the Supabase Auth provider
flags, so it fails the bar as written. It is allowed because the answer is the
same for every caller and changes only when someone edits the Supabase
dashboard. The shared copy is fresh for five minutes (`s-maxage=300`, plus a
60-second `stale-while-revalidate`). The browser can reuse a response for
60 seconds (`max-age=60`). Provider buttons can show earlier dashboard settings
within these cache windows.

Concurrent social and phone availability reads share one pending request.
Before OAuth starts, the client rechecks with
`?fresh=1`, which bypasses that pending request and is never cached.
The exception covers this route alone. It does not loosen the bar for any other remote read.

`/api/pint-drops/census` is the second named exception, by the captain's ruling of
2026-11-11. It returns only the
public aggregate count, never individual drops or author details. Its explicit
fresh and stale windows live in the [census route](../app/api/pint-drops/census/route.ts).
The count can lag behind submissions and removals within those windows.
The [census policy](../lib/dutyCensus.ts) owns count eligibility and suppression.
This exception permits no other mutable community read.

`/api/whats-on` is the third named exception, by the captain's ruling of
2026-12-20. Its body merges bundled rows with the CityMCP live layer, so it
fails the bar as written. Only the answer with no viewer point may be shared:
the CDN keys on the whole URL, so a `near` parameter, any parameter the route
does not read, a repeated parameter, or a value its parsers would rewrite is
answered no-store. A shared answer is fresh for at most two minutes, plus a
30-second `stale-while-revalidate`, and both windows end one second before the
04:00 London rollover, so the edge never serves last night's answer after it.
`whatsOnSharedCacheWindow` in the [handler](../lib/whatsOnHandler.ts) owns that
arithmetic, and `londonServiceDayBounds` owns the rollover. An answer whose
bundled read was degraded, whose live lane failed, missed its deadline or fell
back to its last copy, and every error and 429, stays no-store.

The reader sees an answer up to two and a half minutes old, and the stored
listings in it can be one minute older (`lib/whatsOnListings.server.ts` holds
them). `servedAt` is when the function built it, and the client checks only
that it falls in the current service night. `sourceObservedAt` and
`sourceFreshnessKind` date the listings themselves, so an edge copy cannot
misdate one. The per-IP limiter now runs only on a CDN miss: it guards the
function and the live provider, not each reader, and a 429 is never shared.

| class | contract | verdict |
| --- | --- | --- |
| Night Areas (list and slug) | Bundled config; changes only on deploy | Cached (`jsonCached`) |
| Social sign-in providers (`/api/auth/providers`) | Supabase dashboard flags, the same for every caller | Cached under the named exception above |
| Area news (`/api/area-news`) | Committed facts filtered by the current UTC date | Ready responses use a private browser cache for at most 60 seconds, bounded by the next UTC midnight, with `must-revalidate`. Stale and unavailable responses are no-store. |
| Pint price census | Public aggregate only | Cached under the named exception above |
| Tonight conditions | Public and read-only, but its URL carries `lat`/`lng` | No-store, deliberately |
| What's-On (`/api/whats-on`) | Bundled rows plus a live layer, and it accepts `near=lat,lng` | Cached under the named exception above when the URL carries no viewer point. `near` and every failure stay no-store. |
| Everything actor-gated | Answer differs per caller | No-store, by law |

`__tests__/sharedCacheHonesty.test.ts` is the fence. It sweeps every route file
and fails when a shared-cache header sits beside a per-caller read or a viewer
point.

It first flagged two routes that ship one from a file mentioning
`coarsenViewerPoint`. The captain's ruling of 2026-09-01 set the invariant: no
UN-COARSENED viewer point may ever appear in a URL or a shared cache key, and a
bucket many people share by construction may. Traced against it, both are on the
right side.

`/api/tfl-disruption` is case one. Both callers, `DisruptionLine` and
`TodayTubeCard`, run `coarsenViewerPoint` BEFORE they build the URL, so the key
holds only bucket values and the route's own call is a defensive second pass for
a direct caller. The bucket is three decimal places, roughly a 70 to 110 metre
cell: in the London this strip serves that is a city block holding many people,
and the answer is a whole transport patch, coarser again than the cell that
selected it. The cache stays.

`/api/citymcp/journey` was never a viewer-point cache. Its cacheable GET carries
venue-to-venue coordinates, which are public map data; a journey that starts
where the reader stands goes by POST with `cache: no-store`, which
`useVenueJourney` says in its own comment.

Both stay named in the fence with the reason that ruled them, and the list may
only shrink. The fence now checks the invariant rather than trusting it: every
caller must coarsen above the line that builds the URL, and the viewer-origin
journey must stay on POST.

## The API latency budgets

`perf/api-budgets.json` is the same discipline one layer down: what the public
GETs the map, Today and Out spend on arrival may make a reader wait for. A page
can hold every byte budget it has and still lose the night because the read
behind it took a second.

Six reads are budgeted on p50 and p95, measured as time to the first byte of
the body. `lib/apiBudgets.mjs` owns the runtime rules and
`lib/apiBudgets.ts` supplies the application types; `scripts/probe-api-budgets.mjs`
only measures, so the verdict is unit-tested without a network:

```
node scripts/probe-api-budgets.mjs --base-url https://<deployment>.vercel.app
```

Seeded on 2026-09-01 from eight production samples per route, timed as curl's
`time_starttransfer`, which includes this machine's round trip and a cold
invocation in the first sample. The ceilings are looser again than the seed for
that reason, and the same down-only rule applies to them as to the page
budgets. A route the probe could not measure fails: a budget nothing checked is
not a budget, and an error page is not a fast read.

## Banking the slack

Slack does not stay slack. #1296 is the record of what happens otherwise: a
ceiling set generously, a route that quietly grows back into it, and nobody
able to say when.

So the sweep prints a second table. Any route that beats a ceiling by more than
15% is named as a ratchet candidate, with what it measured and how far under it
sat. A sweep where every ceiling is snug prints nothing, so a quiet run stays
quiet.

It is a WARNING and only a warning. It edits no file and fails no build:
`lib/performanceBudgets.ts` touches the filesystem at all only to read the
ceilings, and `__tests__/lcpBudget.test.ts` holds it to that. A ceiling comes
down because a person decided it should, with the measurement in front of them,
which is the same rule the budget file's own note states.

An unmeasured route is never a candidate. That route is a BREACH, and the
breach table already says so.

## How a run is taken

Against the production build in Desktop Chrome at device pixel ratio 1, with a
CSS viewport of 390x844, a 4x CPU throttle, and every cross-origin request
refused, so a run measures what we ship and never a tile server's morning. Each
route gets a warm-up load whose request lifecycle must fully drain before
measurement, then the median of three measured runs. Two kinds of route are
measured twice more and judged on the median of five: one whose samples disagree
past the tracked width, because a median of three is only a median when the
samples agree, and one whose median lands within `resampleWithinCeilingPct` of
its own ceiling ON EITHER SIDE, because a verdict that close is decided by
jitter and deserves more evidence rather than less. That second band is
symmetric on purpose. It used to fire on any median at or above the ceiling
minus the margin, which has no upper edge, so it bought extra samples on every
figure from a hair under the line out to a route three times over it and never
on one sitting comfortably under: extra samples can only move a median, so a
trigger shaped like that spends evidence exactly and only where it can turn a
red into a green. A route far over its ceiling now buys nothing, because that is
a regression rather than jitter, and the spread rule still covers the run where
a box genuinely stalled. A network that does not drain within 20 seconds fails
the run.

The ceilings do not move because the runner changed.

The method is tracked rather than remembered. It lives in the `method` block of
`perf/route-budgets.json`, which `lib/performanceBudgets.ts` types and both perf
specs read, so a figure cannot be taken one way and compared with a figure taken
another:

| field | value | why it is pinned |
| --- | --- | --- |
| `browser` | Desktop Chrome | One engine, so a run is comparable to the one before it. |
| `viewport` | 390x844 at DPR 1 | A phone's CSS viewport, fixed, because a wider one loads different images and a different number of cards. |
| `cpuThrottleRate` | 4 | A mid-range phone against a CI runner's core. |
| `network` | `chrome-fast-4g` | Loopback is not a network: it has no round trip, so it cannot see a waterfall, and a waterfall is what the `requests` ceiling exists to catch. The profile carries its own numbers because "4G" means different things in different tools. Its `quietMs` and `drainCeilingMs` scale with it, because over a throttled wire an ordinary gap between two requests is longer than a whole loopback load. |
| `thirdPartyBlocked` | true | A run measures what we ship, never a tile server's morning. |
| `warmupRuns` | 1 | Discarded, and its request lifecycle must fully drain, so a cold module load is not charged to the route. |
| `measuredRuns` | 3 | Stated here rather than implied, because "the median" means nothing without an N. |
| `resampleRuns` | 2 | Spent only where the run needs more evidence, so that route's median is taken over 5 rather than 3. A quiet route costs exactly what it did before. |
| `resampleWithinCeilingPct` | 10 | The second reason to spend them, and it reads BOTH WAYS. The spread rule asks whether the samples agreed with EACH OTHER and is blind to where they sit: on 6 September `/map` agreed with itself to 14 per cent and still read 612 ms in one attempt of the job and 956 ms in the next against a 900 ms ceiling, while `/pubs` asked 68 requests in one attempt and 69 in the other against a ceiling of 68. A median within this margin of its own ceiling, on EITHER side of it, buys the extra samples: `\|median - ceiling\| <= ceiling * pct`. The band is symmetric on the captain's decision of 7 September 2026. It only ever ADDS runs and decides nothing. |
| `noisyWarmupRuns` | 2 | What a route carrying a `noisy` record discards before its first counted sample, rather than one. The four marked routes are shells whose SECOND load is the first with caches, modules and fonts all in place, and a warm-up that has not settled is the widest single source of their spread. |
| `noisyResampleRuns` | 4 | And the resample budget such a route may spend, rather than two, so it is judged on the median of seven. Spent only where the resample rules fired, exactly as before. |
| `aggregate` | median | One slow run cannot fail a green route. |
| `boundaryClock` | page | Whose clock stops the count. See below. |
| `sampleSpreadWarnPct` | 12 | How far a route's own samples may sit apart before the run says so. A warning; it fails nothing. |
| `sampleSpreadFloors` | 25 ms / 20 KB / 3 requests / 250 ms | And how wide that gap has to be in the metric's own units. A percentage alone is not information here: server render sits at 3 to 19 ms, so one millisecond of jitter reads as a 33% spread and every route would warn on every run. |

### The noise floor, and which routes carry it

Four routes on these runners cannot measure themselves in three. The 6
September sweep's own method check put their LCP samples 37 to 51 per cent
apart, past this method's tracked 12 per cent width, and inside one run of one
commit `/crawls` measured 304 ms and then 612 ms while `/today` measured 304 ms
and then 708 ms. Two pull requests then went red on routes they had not touched:
#1604 on `/crawls` at 320 against 300, on a branch an interleaved A/B proved
equal to or faster than main on that very route, and #1611, a docs-only change,
on `/today` at 364 against 300 and `/onboarding` at 908 against 900.

The answer to a figure nobody can repeat is more evidence, never a bigger
ceiling. Not one number in `perf/route-budgets.json` moved for this. A route
that has been MEASURED wide carries a `noisy` record naming the metric, the
widest spread recorded and why, and spends `noisyWarmupRuns` and
`noisyResampleRuns` instead of the ordinary pair: two discarded navigations
rather than one, and a median of seven rather than of three or five.

Two rules keep it a measurement rather than a mute button. The mark is
EVIDENCE, so it carries the figure it was made on and can be taken off the day
a route measures narrow again; `__tests__/performanceBudgets.test.ts` refuses a
mark with no recorded spread wider than the tracked width. And it costs an
unmarked route nothing, so a quiet sweep takes exactly the navigations it took
before.

| route | marked on | widest recorded spread |
| --- | --- | --- |
| `/today` | LCP | 51% |
| `/discover` | LCP | 37% |
| `/drinks` | LCP | 37% |
| `/crawls` | LCP | 51% |

`/onboarding` is deliberately NOT marked. It has no recorded wide spread; it
went red at 908 against a 900 ceiling, which is nine tenths of one per cent
over, and the symmetric on-the-line band already buys that verdict its extra
samples. A mark is for a route whose samples disagree with each other, not for
one whose answer sits near its line.

### A ceiling a wide run cannot decide

A wide sample spread says a route could not measure itself, and until 11
September 2026 saying so changed nothing: the median was judged anyway. So a
loaded runner read as a breach on a pull request whose diff had not touched the
route. Job 103319591915 and its re-run on the IDENTICAL commit `3ebac98ac`,
same label, same tree, printed eight and six breached routes and shared three of
them, while the method block reported `/tonight` LCP spreading 133 per cent and
`/activity` server render 400 per cent against a tracked width of 12.

`judgeBudgets` in `lib/performanceBudgets.ts` is the one owner of the rule, and
it is pure, so it is unit-tested with no browser. A verdict is unanimous or it
is not a verdict. A clock is UNMEASURED when all three of these hold, and is
judged on its median otherwise:

a. its samples STRADDLE the ceiling: at least one met it, and at least one went
   past it;
b. they disagree past `sampleSpreadWarnPct`;
c. the excess fits inside the spread that is supposed to explain it:
   `median - budget <= (max - min) / 2`.

**The known limit.** A route whose excess over its ceiling is smaller than its
own jitter cannot be decided by a single sweep, so it is reported unmeasured
every time rather than failed, and a row that keeps appearing there is the
signal to spend real evidence on that route. Every unmeasured row prints its
median, its ceiling and its excess over that ceiling beside the range its
samples ran over, so the same row returning is visible sweep after sweep.

An unmeasured row is reported in its own table, and left off the breach list and
off the ratchet table. Read the three the other way: samples of which not one met
the ceiling are a breach, because no median that evidence allows is under;
samples of which not one went past it are a pass for the same reason; samples
that agree with each other are judged on their median however close to the line
it sits; and a median further over the line than half the spread is a breach,
because noise that size did not put it there. A route running 1200 ms on six of
seven samples with one warm 290 ms sample straddles a 300 ms ceiling and is far
wider than the tracked width, but its median is 900 ms over against a half-spread
of 455, so it stays red. Condition (c) compares two figures the run already
measured and adds no tracked number.

ONLY A CLOCK IS EVER UNDECIDED. `CLOCK_METRICS` names the two: `serverRenderMs`
and `lcpMs` read the machine the sweep ran on, and a loaded box moves them with
no line of the route changing. `requests` and `jsDecodedKB` count work the page
CHOSE to do, so samples that disagree there measured a route loading different
things on different navigations, which is the finding rather than the noise.
They are judged on their median always: an extra chunk on some loads reads as
requests 44, 60 and 62 against a ceiling of 46, and that stays red. The second
run of `3ebac98ac` measured `/pubs` JS decoded 929 to 1185 and `/plan` 782 to
1106, so those rows may go red on the next sweep. That is conditional loading on
two routes, and it gets the same answer as `/crawls`: named for the captain,
never rescued by a wider width or a bigger number.

Both edges are asked in condition (a), because a run has to STRADDLE its ceiling
to leave it undecided. Server render sits at 3 to 19 ms against a 150 ms ceiling
on every route here, so one millisecond of scheduler jitter reads as a wide
spread on a row nothing could put in doubt; naming those would bury the
straddling rows the table exists for.

The anchor is the ceiling itself rather than a band around it. An earlier cut
let the fastest sample sit `resampleWithinCeilingPct` over the line, which
excluded samples of 320, 800 and 1200 against a 300 ms ceiling: a median two
thirds over budget, laundered by a fastest sample 10 ms inside the band. A run
in which no sample ever met the ceiling is a breach whatever its spread.
`medianSitsOnTheLine` still owns that band, because how many samples to BUY is a
different question from what the samples already bought may say. The metric's
`sampleSpreadFloors` entry is deliberately not asked either: it exists so the
method warning does not fire on every route on every run, and a spread wide
enough to straddle the ceiling already carries that relevance.

THE REPORT READS BOTH WAYS. `judgeBudgets` asks every route and every clock, not
only the rows already over their ceilings, so a straddling run is named in the
unmeasured table whichever side of its line the median fell on. The same
evidence may not read as a clean pass in one run and as undecided in the next.
No verdict moves with it: a median under its ceiling still passes, and the gate
still fails on the breach list alone.

AN UNDECIDED CEILING IS NOT BANKABLE EITHER. The ratchet table names ceilings
with slack worth taking down, and a run may not refuse a median and bank it in
the same log: lowering a ceiling off samples the run itself would not trust
makes the fast ones the next sweep's red. `bankableRatchetCandidates` drops
every undecided row, so `findRatchetCandidates` stays blind to the verdict and
pure, and the two are put together in exactly one place.

Replaying every breached row those two runs printed, eleven of fourteen stop
being breaches. The three that remain are the point of the rule rather than a
gap in it. `/today`'s first run spread 103 per cent and its FASTEST of seven
samples was 352 ms against a 300 ms ceiling. `/crawls` in the second run ran 308
to 408 against the same ceiling and never once met it, on a route that already
carries a `noisy` record and had spent the extra samples. `/historic` agreed
with itself to 9 per cent on 408 ms against 400, which is a route sitting on its
line rather than a runner having a bad morning. The answer to all three is the
route or a deliberate decision, never a wider width.

Nothing is loosened anywhere else. No ceiling moved, `sampleSpreadWarnPct` did
not widen, the sweep still declares `retries: 0`, and the resample budget is
spent exactly as before - this decides only what the evidence it bought is
allowed to say.

**Why exclude rather than resample until the spread closes.** Extra samples can
only move a median, so a loop that stops when the spread closes stops exactly
when the noise stopped SHOWING: it launders the measurement rather than taking
it, which is the objection upheld on 7 September against the one-sided rescue
band. It is also a retry with extra steps, and this sweep declares zero retries
for that reason. And the sweep's timeout is derived from `plannedNavigations`, a
worst case that no until-condition has.

### A route that redirects is measured as a redirect

`page.goto` follows a 3xx, so the moment a budgeted route starts redirecting its row
measures the page it lands on, under a ceiling written for the page it used to be.
`/onboarding` did exactly that on 7 September 2026: it began answering 307 to `/` and
shipping no document, and the next sweep read the homepage's 45 requests against the 41
that used to buy an almost empty first-run shell. Nothing had got slower. Measured on a
production build, `/onboarding` and `/` return the identical count, because they are now
the same page.

Both readings of that number are wrong. Calling it a regression takes a ceiling up to hide
a measurement pointing at the wrong page; calling it a win lets any route shed its own
ceiling by learning to redirect.

So the row says what it is. A route budget may carry `redirectsTo`, and the sweep then
measures the redirect rather than the page: one request, no script, no paint, and the
server time the 307 itself took. Two rules keep it honest. The target must carry a budget
row of its own, so the page never falls out of the sweep. And the lane ASSERTS the
redirect, with the `Accept` header a browser sends, rather than tolerating its absence: a
route declared as a redirect that quietly starts serving a document again fails here
instead of passing every ceiling on one request.

Owner: `redirectsTo` in `lib/performanceBudgets.ts`, `measurePerfRedirect` in
`e2e/helpers/perfMeasurement.ts`. Pin: `__tests__/performanceBudgets.test.ts`, "a budgeted
route that redirects".

### Document status before readiness

`loadPerfRoute` validates `expectedStatus` before navigation. Only numeric `200`
and `404` are valid. An omitted field defaults to `200`. Any other explicit
value fails before navigation. The helper checks the actual navigation response
status before it waits for `readySelector`.

Each row in [`perf/route-budgets.json`](../perf/route-budgets.json) owns its
expected status, readiness selector and four ceilings. Measurements of a live
landing and a 404 page are not comparable, even when the ceilings are unchanged.
Declared redirects retain the separate measurement method above.

Implementation: `e2e/helpers/perfMeasurement.ts`.

### Where counting stops, and whose clock stops it

Counting stops at an APP-DEFINED moment, not a wall clock: the later of the
document's own load event and the first in-page frame on which the route's
readiness gate held. A resource counts if it started before that moment; the run
then waits for the network to go quiet so every counted entry carries its final
size.

That distinction is the difference between a gate and a coin toss. `networkidle`
catches or misses post-paint background route prefetch depending on how fast
the box is. The [idle tab warming policy](rules/perf-budgets-and-measured-findings.md#a-static-tab-is-warmed-on-idle-because-a-warm-that-starts-on-the-tap-cannot-finish-on-a-slow-wire)
owns its conditions and timing. The first CI run of this spec measured
`/today` at 2726 KB and the retry at 1186 KB, on one build.

The rule above fixed the byte swing and left a smaller one behind, and #1314 is
its record: on a docs-only commit, `/today` measured 54 requests where the same
tree had measured 43. A markdown file moves neither figure, so the difference was
the runner. The cause was WHOSE CLOCK read the moment. Playwright learns a
selector is visible by polling, and learns the page's clock by a round trip after
that, so a harness-timed boundary lands a poll interval plus a round trip late
and drifts with load. One idle prefetch burst is about ten requests, which is the
size of the swing.

So the boundary is timestamped by the page. An init script installed by
`e2e/helpers/perfMeasurement.ts` carries the whole route table, picks its own row
off `location.pathname`, watches that route's readiness selectors frame by frame,
and records the first frame they held against the document's own time origin -
the same origin `loadEventEnd` and every resource `startTime` already use. Its
visibility test is deliberately no stricter than Playwright's own, because a
stricter one would leave the gate unheld on a route the harness calls ready.

`resolveCountBoundary` in `lib/performanceBudgets.ts` makes that one decision and
is unit-tested without a browser (`__tests__/perfBoundaryClock.test.ts`). The
harness figure survives only as a NAMED fallback: a sample that had to use it is
reported in the run's method warnings, so a drifting run is visible in the log
instead of quietly reading as a heavier route.

### What the sweep does NOT reset, and why route order matters

`preparePerfPage` blocks third-party requests through browser-native
`Network.setBlockedURLs`. Playwright request routing disables the HTTP cache,
so it cannot provide that block for warm-cache measurements.
Every measurement context blocks service workers, including the budget, A/B
and UX report contexts. This keeps worker caching outside the measurements.
The cache-isolation regression in `e2e/performance-budget.spec.ts` checks both
rules through actual requests and browser cache behaviour.

`resetPerfState` clears cookies, `localStorage` and `sessionStorage` before every
route, because one sweep shares one page and a route was otherwise measured with
whatever the last one stored. It does **not** clear the HTTP cache.

That is deliberate and it matches what the method claims to describe - a
returning visitor, not a first-ever one - but it has a consequence worth stating
plainly rather than leaving for the next reader to rediscover: **a chunk fetched
by an earlier route is warm for every later one, so route order is a hidden
variable in the sweep.**

It is not a small effect. `/pal` measured 1200 ms LCP in second position and
540 ms in seventh, on identical code, because by the seventh route the auth chunk
it waits for was already in the cache. Two rules follow:

- A figure is only comparable to another taken **in the same position** in the
  same route order. The order is the order of `routes` in
  `perf/route-budgets.json`, so inserting a route changes what every route after
  it measures.
- A before-and-after comparison must run both sides with the same order and the
  same base commit, and is worth more samples than the enforced three. One sweep
  per side is not enough to tell a real change from between-run variance: on one
  such pair `/discover` appeared 504 ms worse and `/out` 532 ms better, and a
  seven-sample pass on the same two builds put both within 20 ms.

### What a run prints

Five tables, in this order:

- `[perf-budget]` - every route and metric against its ceiling.
- `[perf-budget][samples]` - every individual sample beside its median and the
  spread between them. #1314 asked for exactly this before choosing a fix: a run
  that reports only its median cannot say whether a swing happened inside the run
  or between runs, and those two have different fixes.
- `[perf-budget][method]` - facts about the MEASUREMENT rather than about the
  code: a route whose samples sat further apart than `sampleSpreadWarnPct`, and
  any sample that fell back to the harness clock. Reported, never failed on.
- `[perf-budget][ratchet]` - printed only when there is slack worth banking: a
  ceiling a route beat by a clear margin, which an undecided ceiling is never
  offered as. "Banking the slack" above owns it.
- `[perf-budget][unmeasured]` - printed only when there is one: a ceiling this
  run could not decide, with the median it would have judged, that ceiling, the
  median's excess over it in the metric's own units, the range the samples ran
  over and how far apart they sat. It is left off the breach list and off the
  ratchet table, it is reported whichever side of the ceiling the median fell
  on, and it is NOT green. See below.

### Run it locally

Run it locally the same way CI does:

```
PUBMAX_PERF_BUDGET=1 npx playwright test e2e/performance-budget.spec.ts --project=chromium --workers=1
```

A failing run prints one row per breach: route, metric, measured, budget, and
how far past the ceiling it went.

### One thing already tried, so nobody tries it blind again

Warming the auth chunk at module-execution time - so the browser asks for it
before hydration rather than from an effect after it - was built, tested and
measured, and it was **dropped**. The record is worth keeping because the idea is
an obvious one to have twice.

It works: `/pal` is the one route whose readiness really waits for the session to
answer, and its auth chunk started at 1183 ms against about 112 ms for every
other chunk. Moving that earlier is a genuine saving. It is just a small one, and
it is not free.

Measured on one base, seven samples a route, identical order:

| route | before | after |
| --- | --- | --- |
| `/discover` | 752 | 736 |
| `/social` | 600 | 584 |
| `/feed` | 692 | 672 |
| `/pal` | 556 | 540 |
| `/out` | 544 | 540 |
| `/tonight` | 208 | 204 |
| **`/map`** | **632** | **728** |

Four to twenty milliseconds better on six routes, and 96 ms worse on `/map`,
whose before and after distributions do not overlap (minimum 528 against 700).
The cause is bandwidth rather than scheduling: on a throttled wire the 220 KB
chunk competes with the map's own shard reads during its paint window. `/pal`'s
own gain stays small because that route waits on hydration as well as on the
chunk, so an earlier download saves tens of milliseconds rather than the hundreds
the 1183 ms figure suggests.

`/map` is the product. Captain's ruling, 2026-09-04: a 96 ms loss there outweighs
4 to 20 ms elsewhere, so the module-scope warm is not taken. An idle-scheduled
variant was deliberately NOT tried, on the same reasoning: warming after first
paint lands close to where the effect already runs, so it would buy back the
`/map` cost by giving up the gain.

## The speed score

`scripts/speed-score.mjs` gives four pages (`/`, `/map`, `/plan` and one pub page)
a Lighthouse performance score, on mobile and desktop, as the median of three runs.
Chrome draws WebGL in software, as PageSpeed does. The route ceilings stay the law
for each route. The score answers one question: did this change make the page slower?

Each load starts on `/robots.txt` of the site, not on `about:blank`. Every response carries
`Cross-Origin-Opener-Policy: same-origin`, so a load from `about:blank` moves the tab to a
new renderer, and Chrome can commit the page there before the trace reaches that renderer.
Lighthouse then has no navigation start and gives no score (`NO_NAVSTART`). A load from the
same origin stays in the renderer the trace already follows.

- **On a pull request** that changes what a browser downloads, `speed-score.yml` builds
  the branch and its base with the keyless browser-test environment, serves both on one
  runner and takes turns between them. One job scores all four pages, so each side is built
  once, both at the same time. It stops after two runs a side when the third cannot change
  the answer: the median of three never leaves the range of the first two. It measures a
  slowdown larger than the noise twice before it fails.
- **After a production deploy**, `prod-smoke.yml` scores the live site and compares it with
  the last score this repository recorded (the `speed-score-live-*` artifacts, kept
  90 days). It writes a warning for a drop larger than `LIVE_NOISE` and never fails the
  smoke run.
- **The noise** is measured, never chosen. Dispatch `speed-score.yml` to compare one commit
  with itself four times. On 23 December 2026, 64 same-commit comparisons on
  `ubuntu-24.04` moved the score by 3 points at most. Blocking time moved by 20 per cent at
  most on pages that block for seconds, and by 106 ms at most on the others. One live
  deployment differed by up to 8 points on mobile (three runners) and 1 on desktop (two).
- **Blocking time is judged as well.** Software WebGL blocks `/map` and the mobile home page
  for many seconds, so their score is already at its floor for blocking time. A planted
  600 ms block turned `/`, `/plan` and the pub page red but passed on `/map`, where a
  slowdown must exceed about a fifth of the blocking time.

## Changing a number

A budget is a ratchet. Take one DOWN whenever the measured figure has been
comfortably below it for a while: that is the point of the exercise.

Take one UP only deliberately, in the same commit as the change that needs it,
with the reason and the new figure measured rather than guessed. A budget raised
to make a red build green is not a budget.

That half of the law used to be enforced by whoever happened to read the diff.
`scripts/check-budget-ratchet.mjs` is the pawl. It needs no browser and no
build, so it runs with the source gates of `ci.yml` on every pull request
(`npm run gate:budget-ratchet`). The trap it closes is specific: when the gate fails, the fastest way to
make the red go away is to raise the ceiling, and #1314 is the record of a gate
failing on unchanged code and pushing an author toward exactly that move.

So a raise is not forbidden - forbidding it would make the law a lie the first
time a route legitimately needs room - it is made impossible to do QUIETLY. A
raise needs a `ceilingRaises` entry on the route:

```json
"ceilingRaises": [
  { "metric": "requests", "from": 50, "to": 60, "measured": 52, "why": "..." }
]
```

A raise needs the captain's word. The gate cannot check that: it checks that
the record exists and is true to the file. The `from` is checked against the
base branch's actual ceiling, so it cannot be written from memory. A raise with
a record still prints in the job log, as a warning on the run and in the job
summary under "Budget exceptions", because allowed is not the same as
unremarked. The record stays in the file afterwards, which is what makes the
next reader able to ask whether the debt was ever paid.

One ceiling carries one, and it is worth reading because of what it says about
the row rather than about the route. `/drinks` went from 400 ms to 1000 ms on
6 September 2026, on the captain's ruling. `app/drinks/page.tsx` has been a
`permanentRedirect` to `/social?tab=discover` since #765 on 6 August, so the row
has been measuring the discover tab plus one redirect round trip, while
`/discover` is budgeted 1000 ms for exactly that content and passes at 688 ms.
The 400 was written for a drink lanes page that no longer exists. Measured 684 ms
on the runner (samples 708/684/488) and, locally against a production build under
the tracked throttle, 856 ms against `/social`'s 692 ms in the same run with
identical decoded JS. It goes to `/discover`'s own figure and no further, so the
redirect can never cost more than the page it lands on. Every other route was
brought back under its ceiling instead of being given room: see "The one route
over its ceiling" above.

One correction to the record, because a gate's history is part of the gate.
#1589's own PR body said "No gate is loosened", and it was wrong twice over: that
commit took the `/drinks` LCP ceiling from 400 ms to 1000 ms on the captain's
word, which is the raise recorded above, and it added the on-the-line resample,
whose band had no upper edge and so bought extra samples on every breach and on
no figure sitting comfortably under the line. Both were argued and both were
allowed; neither was "no gate loosened". The band was made symmetric on
7 September 2026, which removes those rescue attempts and adds none, and the
`/drinks` ceiling stands where the captain put it.

Adding a route is cheap: one entry with a `readySelector` the route really
renders and one sentence of `why`. Removing one is refused by the check, because
an unmeasured route reads as a pass and never fails again.

## Which routes are budgeted

Every route the site serves a stranger. That is two lists.

**The 36 with no dynamic segment**, which is every such `page.tsx` less two:

- `/admin`, which answers 401 to an anonymous request and renders a token form
  rather than a route.
- `/map/arrival`, which is not navigable: the proxy rewrites a `/map` request to
  it when the document really differs (`lib/mapDocumentTwin.ts`), so it is
  measured as `/map`.

`/profile` is budgeted as `/u/you`, the document it actually serves. Budgeting
`/profile` measured a server redirect rather than a route, and the page clock
said so by falling back to the harness clock - which is the fallback earning its
place on its first sweep.

Dynamic families use concrete URLs that a browser can open. The original
additions on 7 September 2026 included `/borough/westminster` (the heaviest borough, 200 priced pubs on a
33,441px page), `/historic/prospect-of-whitby`, `/landmark/big-ben`,
`/ledger/venue-eltcmh`, `/bar-tab/venue-eltcmh`, `/drink/guinness`,
`/area/clapham/drink/guinness`, `/pint-index/2026-06`, plus the two static
pages that had been missed, `/spoons-value` and `/account/delete`.

The retired area-brand entry follows the
[document status contract](#document-status-before-readiness).

The current venue and legacy redirect budgets are owned by
[`perf/route-budgets.json`](../perf/route-budgets.json).
The [venue page guide](../README.md#venue-page) owns their destinations.
Earlier measurements of standalone pages do not measure the combined venue page.

`/dog-of-the-week` joined on 30 October 2026: Dog of the week, the photo wall's
newest approved Dog photo. Like `/wall` it is user content and not
sitemap-listed, and it is budgeted anyway, seeded unmeasured from the
`/contributors` row. The same 30 October sweep measured its keyless empty state
at LCP 296 to 452 ms over five samples, a worst sample above the 400 ms seed, so
the row is held at its seed and the cause is to be found; `/contributors` read
348 to 564 ms on the same box. `/time-machine` was measured in the same run and
its ceilings came down to 907 KB, 41 requests and 605 ms.
The run's log excerpt, identities and limits are in
`docs/proof/2026-10-30-round5-perf-sweep/`: a loaded-box run on Linux with
software WebGL, not acceptance.

`/press` and `/pub-crawl-cost` joined on 30 October 2026 with the backlink
playbook (`docs/growth/BACKLINK_PLAYBOOK.md`). Both are seeded in family with
`/how-we-estimate` and come down at the next sweep.

`/tools` joined on 7 November 2026: the pub comparison form
(`docs/PUB_COMPARISON.md`). It is sitemap-listed and loads no map or voice
SDK. Its row is seeded unmeasured in family with the planner and comes down at
the next isolated production sweep.

The rule they close is that **a route the sitemap advertises carries a budget**,
and `__tests__/sitemap.test.ts` enforces it per family. The gap it found was
`/spoons-value`: crawlable and sitemap-listed. At the time, it was unmeasured
and served 683 KB of HTML over 806 server-rendered table rows. The table now
renders up to 24 matching rows on the server. Its current document size has not
been measured here. `scripts/check-budget-ratchet.mjs` already refuses the REMOVAL of a
budgeted route, on the reasoning that an unmeasured route reads as a pass and
never fails again; it had no rule for a crawlable route that was never added.

`/map/london` represents `/map/{city}`. It shares the map shell ceilings with
`/map` and has its own script record because the two pages load different scripts.

These ten were seeded on a laptop under the tracked throttle rather than on the
runner, so their ceilings are set in FAMILY with `/about` and `/pubs` the way
`/webmcp`'s were, not at the measured figure: a request count taken on one box
is not comparable to CI's. CI's sweep is the oracle. Take them DOWN at the next
sweep, never up.

**And `/credits`**, added on 16 October 2026 with the page itself. It is on the
legal shell, so it takes the same ceilings as `/how-we-estimate`, and it was
measured before its row was written: on a production build of its branch, five
samples beside `/privacy`, `/terms` and `/how-we-estimate`, it rendered in
16 ms, decoded 835 KB of JS over 31 requests and painted its LCP at a median of
372 ms (worst 412). Like the ten above, those figures came from a laptop under
the tracked throttle, so CI's sweep is the oracle. Take them down, never up.

**And `/compass`**, added on 30 October 2026 with the Pint Compass page. It is a
noindex client shell like `/near`, and nothing on it loads until the reader
taps Start, so its figures are the shell's. It was measured before its row was
written: on a production build of its branch, eleven samples beside `/near`,
it rendered in 17 to 43 ms, decoded 915 KB of JS over 39 requests on every
sample, and painted its LCP at a median of 348 ms (worst 652). The ceilings use
this file's own margins, so LCP is the worst sample plus 25 percent: 815 ms.
`/near` read 340 to 616 ms on the same box against its 400 ms ceiling, so that
box runs slow. CI's sweep is the oracle. Take them down, never up.

**And `/routes/victorian-soho`**, added on 30 October 2026 with the named route
family (`/routes/{slug}`, SEO audit #2126). It was measured before its ceilings
were set, while it still rendered per request; it joined the CDN document list
the same day: on a production build of its branch in a Linux container, three
samples after one warm-up, it rendered in 28 to 29 ms, decoded 775 KB of JS over
32 requests on every sample, and painted its LCP at 220 to 276 ms. The ceilings
use this file's own margins: 892 KB, 37 requests, the 150 ms render floor and
an LCP of 345 ms (the worst sample plus 25 percent). That box is not CI's
runner, so CI's sweep is the oracle. Take them down, never up.

**And `/area/piccadilly-soho`**, added on 30 October 2026 with the area root
family (`/area/{slug}`, SEO audit #2126, the captain's floor of 15 priced
pubs). It has the most priced pubs of any published area (71). The first build
rendered it per request, and it measured 227 to 288 ms of server time, over
the 150 ms floor. So the page is prerendered and held by the CDN, like the
area-by-drink pages. Measured again on a production build of its branch in a
Linux container, three samples after one warm-up: it rendered in 82 to 84 ms,
decoded 776 KB of JS over 32 requests on every sample, and painted its LCP at
300 to 384 ms. The ceilings use this file's own margins: 892 KB, 37 requests,
the 150 ms render floor and an LCP of 480 ms (the worst sample plus 25
percent). That box is not CI's runner, so CI's sweep is the oracle. Take them
down, never up.

## The pin-ready record on /map

`/map` carries one extra tracked block, `pinReady`. It is not one of the four
budgeted metrics, because it is not a page cost: it is the moment the product
becomes usable. It is kept beside the route it describes so the figure and the
ceiling live in one place, and `e2e/mobile-map-chrome-fit.spec.ts` now READS
`targetMs` from here rather than restating it. That was two owners for one
number, and ratcheting the recorded target down did nothing to what the spec
actually enforced.

The target came down from 4000 ms to **2500 ms** on 2026-09-03, against a
measured 1822 ms. The previous record said 3336 ms; the bounded opening viewport
(the city's own view rather than world bounds, with the surrounding ring waiting
for idle) is what closed that gap, and nothing had banked it. 2500 leaves 37%
headroom, so it can come down again.

| Field | What it is |
| --- | --- |
| `path` | The document measured. `/map/london` is the per-request city route, not the CDN-cached `/map`. |
| `targetMs` | The CEILING, and its ONE owner. The spec reads this field rather than restating it, and `scripts/check-budget-ratchet.mjs` refuses a commit that takes it up. |
| `measuredMs` | The last RECORDED figure, not a second ceiling. It is a note of where we stood. |
| `signal` | What was waited for: painted pins the collision index kept, off `components/map/canvas/paintedPinProbe.ts`. |
| `viewport` | The phone the promise is made to. |
| `note` | How the figure was taken, in one sentence. |

The pin-ready test in `e2e/mobile-map-chrome-fit.spec.ts` opens the route cold,
waits up to sixty seconds on the painted-pin probe, and always records
`pinReadyMs` as a Playwright annotation. That proves pins paint on every run.

The `targetMs` ceiling is enforced only when `PUBMAX_PIN_SLA_ENFORCE=1` is set
(GPU or real-device runs). That one variable does BOTH halves: it arms the
ceiling AND drops the spec's `--use-angle=swiftshader` launch override, so the
enforced run measures the machine's own renderer. Stock CI keeps SwiftShader
software rendering, which routinely exceeds five seconds even when pins do
paint; failing that build on the ceiling would be noise, not a product
regression. Set the variable only on a box with a real GPU - a software
fallback under an armed ceiling fails for the reason the gate exists to
excuse.

Nothing enforces `measuredMs`: re-measure it by running that spec against a
production build and reading the `pinReadyMs` annotation, then update it in the
same commit as the change that moved it. Take `targetMs` DOWN under the ratchet
rule above; raising it is raising the promise, which is a captain decision
rather than a number to edit.

## The first pin on a cold, throttled /map

The pin-ready record above is taken on a warm box with a real renderer. The
audit's R2 rig is the other question: a phone at 390x844 under a 4x CPU throttle
on Slow 4G, cold. `docs/perf/baseline-2026-09-05.md` measured the first tappable
pin there at about 14.6 s and named the eight seconds between "everything needed
is in hand" and "a thumb can hit a pin" as the next lane. This is that lane.

### The rule that shipped

**Until the pins have painted, the wire belongs to the pins.**
`lib/mapFirstPinStreams.ts` owns it and names the closed set of held lanes: the
slim shard rings, the UK base layer, the ambient POI overlay and (added after
this measurement) the London restaurant pack. Nothing is
dropped and nothing new is fetched; the sides fill in the moment the map has
something a thumb can hit. A hold is never a cage - a painted pin, the shell
deciding there is no canvas at all, or the hold's own ceiling each end it, and
that ceiling is DERIVED from `MAP_CANVAS_READINESS_CEILING_MS` rather than
typed.

## The second navigation

This is a tap between tabs in a session that is already open. A warm switch costs
the remount alone. A cold switch is a full server render.

The seams:

- **`experimental.staleTimes` in `next.config.mjs`** is the window. See the
  [Router Cache policy](rules/app-proxy-csp-caching-and-file-tracing.md#a-tab-you-have-already-opened-is-not-a-page-you-have-to-fetch-again)
  for its safety conditions, the `/admin` document guard, and test coverage.
- **`lib/surfaceDataCache.ts`** is the data half. The
  [browser cache policy](rules/app-proxy-csp-caching-and-file-tracing.md#a-tab-you-have-already-opened-is-not-a-page-you-have-to-fetch-again)
  owns reuse, revalidation, service-night validity, and account boundaries.
  On the same lap set, Tonight's listings reached the screen on a return in
  197 ms p50 / 344 ms p95, from 417 / 660.
- **`components/nav/IntentLink.tsx`** warms a dynamic destination on intent
  instead of prefetching it on sight. A Tonight arrival used to fire about twenty
  `/plan?occasion=…` and `/pal/chat?ask=…` server renders in front of the
  listings it was still fetching.

Keeping tabs MOUNTED instead - parallel-route slots rather than navigations -
was considered and rejected on the same numbers. The remount is what is left of
a warm switch, and it now measures 30-46 ms; against that, every other page
would carry the map's tree, its effects and a live WebGL context all session.
The JS heap over one lap reads 8.8 MB on arrival at `/today` and 15.8 MB after
visiting every tab, of which the map step alone is +3.3 MB. Route JS is retained
once loaded either way, so persistence would buy back tens of milliseconds and
charge the heaviest route to every surface.

## What holds the numbers up

These are the seams a regression usually comes through. Each carries the reason
in its own file:

- **The document CSP policy controls server render cost.** A nonce-bearing page
  view requires a function invocation instead of a CDN document hit. The
  [CSP and cached-document policy](rules/app-proxy-csp-caching-and-file-tracing.md#only-the-listed-documents-are-exempt-from-the-nonce-and-the-two-lists-are-the-fence)
  owns the exemptions, static-render requirements, ISR windows, map arrival
  routing, and regression coverage.
- **Bundled data is read once per instance, never once per request.**
  [`lib/venuePriceIndex.ts`](../lib/venuePriceIndex.ts) owns the shared price
  dataset cache. Its comments define concurrent reads and read-failure behaviour.
- **No third party is on a render path without a deadline.**
  `WEATHER_TOP_UP_RENDER_DEADLINE_MS` in `lib/weatherFreshness.server.ts` bounds
  the live weather top-up; past it the reader gets the cached reading with its
  honest staleness line and the top-up finishes in the background.
- **No share card lives at the root segment.** Next folds a segment's
  `opengraph-image` into a metadata module that every descendant page's server
  function carries, and at the root that is every page on the site. A
  `import()` inside the handler does not help, because the tracer follows it.
  The homepage card is therefore a route (`app/api/home-card/route.tsx`) named
  by the homepage's own metadata. A card that only some subtree pays for may
  stay a file convention.
- **The map's eager JS has its own older fence**,
  `e2e/map-perf-budget.spec.ts`, kept because it states the map-specific
  regression cliff the audit measured.
