# Local development

Follow the [quick start](../README.md#quick-start) for a clean checkout.
The [contribution guide](../CONTRIBUTING.md) covers scope and proof.
Read [AGENTS.md](../AGENTS.md) and the instructions in the folder you change.

## Stack

The web app uses Next.js App Router, React and TypeScript. MapLibre draws the map with OpenFreeMap tiles and a CARTO fallback.
Supabase provides Postgres, authentication and file storage. Capacitor wraps the web app for iOS and Android.
We use Vitest for unit tests, Playwright for browser tests and Vercel for [deployment](DEPLOYMENT.md).
See [package.json](../package.json) for versions and the [native guide](CAPACITOR_WRAP.md) for the mobile builds.

## Local data and accounts

Without keys, the dev server uses in-memory stores. Pub history answers use the facts in the project.
For persistent storage, copy [the environment template](../.env.example) to `.env.local` and configure a local Supabase project.
Use the [local account guide](testing/signed-in-review.md) to test sign-in. A signed-in preview writes to production.

[Pub Pal setup](PUB_PAL_SETUP.md) covers optional Claude text chat and ElevenLabs voice calls.
The [ChatGPT integration](integrations/chatgpt-night-architect.md) has a separate setup.

### Demo data

Set `NEXT_PUBLIC_DEMO_CONTENT=on` before a local build to include sample Pint Drops and featured crawls.
The browser tests enable these samples. Demo records carry a `demo` tag and do not count towards price or story metrics.
Leave this flag off in preview and production. Changing it requires a new build.

## Checks

Run `npm run verify:no-mistakes:changed` before you push. To install the optional pre-push hook, run `npm run setup`.
The [verification rules](../AGENTS.md#verifying) reserve full runs for CI unless the owner requests one.

| Task | Command or guide |
| --- | --- |
| Check types | `npm run typecheck` |
| Run a focused unit test | `npx vitest run <test-file>` |
| Run the browser tests | [Playwright setup](../e2e/AGENTS.md) and `npm run test:e2e` |
| Test Plan sign-in | [Disposable test accounts](testing/signed-in-review.md#disposable-plan-recovery) and `npm run test:e2e:plan-auth` |
| Capture a change | [Browser proof guide](../.agents/skills/verify-pubmax/SKILL.md) |
| Check a pull request | [CI runbook](CI_RUNBOOK.md) |

`npm run verify` runs the full checks. `npm run ci` also builds the app.
`npm run ci:isolated` uses a separate Next.js output folder and restores tracked files.
The [database tests](../scripts/rls/postgresSuites.mjs) and the database type check need PostgreSQL 16.
A skipped database check gives no proof that the policies work.

## Phone performance

Build and serve with the same private output folder. Use a free port.

```sh
export NEXT_DIST_DIR=.next-prod PUBMAX_E2E_KEYLESS=1
PUBMAX_TRACKED_OUTPUTS=public/data node scripts/run-with-restored-next-env.mjs npm run build
npm run start -- --hostname 127.0.0.1 --port 3200
```

In another terminal, run `npm run perf:pubmax-speed:smoke` for one Chromium sample.
Use `npm run perf:pubmax-speed` for five samples per available task in Chromium and WebKit.
The [measurement script](../scripts/pubmax-speed-harness.mjs) defaults to `http://127.0.0.1:3200`.
Set `PUBMAX_SPEED_BASE_URL` if you chose another port.

Both browsers use a 390 × 844 touch viewport. WebKit runs without throttling.
Chromium uses 150 ms latency, 1.6 Mbps download speed and 4× CPU throttling.
The first priced pin counts when the browser shows a price button or paints a priced pin or cluster.
Other tiles can still be loading.

The script appends samples and medians to [the results](../data/pubmax-speed/results.md).
It uses the commit from `/api/version` when available. Compare the same task, profile and metric.
See the [performance rules](../perf/AGENTS.md) before changing a budget.

## Venue detail index

`npm run build:slim` builds the map packs and venue details together.
`npm run build:venue-details` refreshes the two local detail files without changing the committed packs.

| Files | Use |
| --- | --- |
| `public/data/venues_slim.manifest.json`, `venues_slim.core.json` and `venues_slim.cell.*.json` | London loads the cells in view, then their neighbours. |
| `public/data/venues_slim.json` | Server readers that need the whole index. |
| `public/data/nearby_london_prices.json` | Nearby uses this smaller London pack when available. It can fall back to the full city index. |
| `data/generated/venue_detail_index.json` and `venue_details.jsonl` | The venue API uses byte offsets to read one pub's details. Git ignores both files. |

Outside production, missing detail files can fall back to the raw data.
Run `npm run build:city-slim` to rebuild city packs.
Run `npm run build:map-search` after both the city packs and `npm run build:places-enrichment` are current.

## Map data attribution

[OpenStreetMap contributors](https://www.openstreetmap.org/copyright) supply data under the Open Database Licence (ODbL) 1.0.
This includes the [London place names](../public/data/london_localities.json) and the [base pub layer](../public/data/uk_base/README.md).
The [place name builder](../scripts/gen_london_localities.mjs) keeps the credit in the file.
The [map credits](../components/map/canvas/tokens.ts) apply to both pub layers.

## Further reading

- [Product direction](factory/vision.md), [terminology](../CONTEXT.md) and [design rules](../DESIGN.md)
- [Codebase tour](teach.md#repo-map), [mobile navigation](MOBILE_FLOW_SPEC.md) and [map links](MAP_URL_PARAMS.md)
- [Price data](../data/README.md), [UK base data](../data/osm/uk/README.md) and [historical prices](../public/data/price_history/README.md)
- [Data sources and freshness](WAYFINDER_LIVE_DATA.md), [scheduled jobs](CRON_PLANE_RUNBOOK.md) and [public price pages](specs/governed-priced-landings/PRODUCT.md)
- [Referrals](REFERRALS.md) and [walking route refunds](SOFT_LAUNCH_RUNBOOK.md#walking-route-refunds)
