# Production smoke suite

Real journeys against a deployed PubMaxxing site. Nothing is mocked and no local
server starts. The suite has its own config, `playwright.prod-smoke.config.ts`,
and the main browser suite ignores this folder.

## What it covers

| Spec | Journey | Writes |
| --- | --- | --- |
| `public.spec.ts` | The landing page loads. | None |
| `public.spec.ts` | The London and Manchester maps paint a pin or a tappable cluster. | None |
| `public.spec.ts` | A pub search opens the venue sheet. | None |
| `public.spec.ts` | The venue sheet shows opening hours and a Google Places address. | None |
| `public.spec.ts` | The coffee lens shows a Shoreditch cafe's listed prices. | None |
| `signed-in.spec.ts` | The smoke account signs in with handle and password. | A session |
| `signed-in.spec.ts` | Pub Pal returns a priced draft that opens in Plan for a crawl request that includes a start time. | One Pub Pal turn |
| `signed-in.spec.ts` | Pub Pal answers a message typed into "Message your Pub Pal" on `/pal`. On the first run it walks the five-step Pub Pal setup a new account meets. | One Pub Pal turn, and a Pal on the first run |
| `signed-in.spec.ts` | A Plan is created and locked in. | One Plan, then abandoned |
| `signed-in.spec.ts` | A venue is saved to "Want to Visit". The reserved smoke account's list stays private. The seeded account's public list shows the venue. | One save |
| `signed-in.spec.ts` | The owner's profile shows the save through `/u/you#saved-pubs`. The reserved smoke account's public profile returns 404 to a signed-out visitor. | None |
| `signed-in.spec.ts` | The save is removed again. | The save is removed |
| `signed-in.spec.ts` | The account signs out. | None |

The signed-in journeys share one session and run in order. Each write is undone
before the run ends, and `afterAll` undoes it again when a journey fails partway.

- **Plans have no delete.** The suite sets its Plan to `abandoned`, the end state a
  host can choose. The row stays in the database.
- **Saves toggle.** The suite taps the same list chip again to remove the save.
  It reads the owner's saved rows from `/api/saved-pubs` through the map's save
  picker before deciding whether to tap. It removes a save left by a failed run
  before creating the next save.
- **Pub Pal turns.** The [cron runbook](../../docs/CRON_PLANE_RUNBOOK.md#what-runs-when)
  owns their scheduled deletion.
- **The Pal stays.** The first run creates the smoke account's Pal through the
  setup a new user meets. Every later run finds it and goes straight to the
  message box.

### A firewall deny is infrastructure, not a failed journey

On 6 October 2026 the save journey failed with a 429 that never reached the
app. The response carried `x-vercel-mitigated: deny`, a header only Vercel's
edge firewall sets. The app's own rate limit answers a 429 without it. The run
had fired about 25 parallel API reads in one second from one runner IP, and the
firewall refused that burst and then unrelated routes for several seconds.

`firewall.ts` gives the suite two rules:

- **A 429 is retried with a pause.** The API reads (`hasSave`, abandoning the
  Plan) retry up to three times, after 2 s, 4 s and 8 s. The save step repeats
  whole when a deny landed while it ran. Each try reads the list first and taps
  only when the save is not yet where the journey wants it, so a tap that
  landed beside an unrelated deny is never undone.
- **A deny that outlasts the retries fails as `INFRASTRUCTURE`.** The error names
  Vercel's edge firewall and the URL, and every deny is annotated on its test as
  `infrastructure`, so the report does not read it as a defect in the page.

The app's own 429 is retried the same way and, if it persists, is returned to
the journey's assertion unchanged.

## Run it

```sh
# Read-only: the signed-in journeys skip without credentials.
npm run test:prod-smoke

# Full run with the smoke account.
SMOKE_USER_HANDLE=... SMOKE_USER_PASSWORD=... npm run test:prod-smoke

# A local production build of a commit that is not deployed yet.
SMOKE_BASE_URL=http://localhost:3400 npm run test:prod-smoke
```

Plain `http` is accepted on loopback only. Every other origin must be `https`.

The HTML report goes to `playwright-report/prod-smoke/`. Each journey's
screenshot goes to `test-results/prod-smoke/<test>/`.

The suite uses one worker and no retries. A flaky journey fails the run so that
someone sees it. Timeouts allow for real network latency instead.

## After every deploy

`.github/workflows/prod-smoke.yml` runs the suite when Vercel reports a
successful Production deployment to GitHub. It checks out the deployed commit,
so the specs match the code they test. Vercel's Git integration sends that
report. The [gated API deploy](../../docs/DEPLOYMENT.md#gated-api-deploy)
owns production releases and their smoke dispatch.
For a separate manual check, start the workflow with the deployment that the
live site must serve:

```sh
gh workflow run prod-smoke.yml --ref main -f deployment_id=dpl_...
```

Replace `dpl_...` with the deployment ID from the Vercel API response.
A dispatched run tests its selected ref. Use a ref whose commit
matches the deployment.

Before the suite runs, the workflow checks the live deployment's identity.
The trigger determines the expected deployment:

- A deployment-status event supplies the deployed commit. The workflow compares
  it with the `gitCommitSha` from `https://pubmaxxing.com/api/version`. If
  another commit already serves production, the run skips with a notice.
  An invalid or missing event commit, or a missing live commit, fails the run.
- A dispatch with `deployment_id` requires the live site to serve that ID.
  A mismatch fails the run and leaves the named deployment unverified.
- A dispatch without `deployment_id` tests whatever production serves when the
  initial check runs.

After binding the deployment, a GET-only check verifies database health,
public page HTML and venue data. It checks the deployment ID before and after
those requests. A failure stops the browser suite. Run this check on its own
with `npm run test:postdeploy-smoke`. It always targets production.

Unless the run is cancelled, the workflow checks the live deployment ID after
the suite, even if the suite failed. A changed or missing ID fails the run.
The named deployment remains unverified because the suite cannot provide a
complete verdict for it.

The workflow reads deployment identity and tests journeys through
`https://pubmaxxing.com`. It never requests generated `*.vercel.app` URLs.
See the [deployment runbook](../../docs/DEPLOYMENT.md#captain-owned-supabase-url-config)
for access requirements on generated URLs.
The smoke account's secrets never go to another origin.
`SMOKE_BASE_URL` is for local runs only.

The workflow sets `SMOKE_REQUIRE_SIGN_IN=1`. If a secret is missing, the run
fails instead of quietly testing only the read-only half.

## Make the smoke account

The captain makes the account and the secrets. An agent never does.

1. Choose a mailbox the team controls and does not use for anything else, such
   as a plus address.
2. Open `https://pubmaxxing.com/login`, choose **New here**, and sign up with
   that email. Use the reserved operational handle `pubmaxx_smoke`.
   The public-access policy in [`lib/accountPublicAccess.server.ts`](../../lib/accountPublicAccess.server.ts)
   excludes this handle from public profile lists, contribution reads, and saved-list pages.
3. On the profile, create a password. It needs at least 8 characters, with one
   capital letter, one number and one special character.
4. Sign out. Then sign in once with **Sign in with handle and password** to
   prove the pair works.
5. Add two repository secrets in GitHub under Settings, Secrets and variables,
   Actions:
   - `SMOKE_USER_HANDLE`: the handle without the `@`.
   - `SMOKE_USER_PASSWORD`: the password.
6. Start the workflow as described in [After every deploy](#after-every-deploy).
   Check that every journey passes.
   The first run also meets a Pub Pal for the account, as a new user would.

Keep the account for the smoke suite only. Do not follow people, join crews or
post with it. The suite assumes the "Want to Visit" list holds nothing it did
not put there.

Sign-in uses the handle, not the email. The site has no email and password
form: email sends a magic link, and passwords pair with a handle
(`/api/auth/handle-password`).

## Prove the signed-in half locally

The signed-in journeys can run against a local Supabase with a seeded account,
before the smoke account exists. A production build cannot do this: its content
security policy admits only `*.supabase.co`, so the app must run as `next dev`.

1. Start Docker, for example `colima start`.
2. Copy `supabase/` to a scratch folder, change its `project_id`, and run
   `supabase start` there. It applies every migration.
3. Put the stack's URL, publishable key and service-role key in the environment
   as `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.
4. Seed the account: `PUBMAX_E2E_LOGIN=1 VERCEL_ENV=development npm run e2e:seed`.
   It writes the handle and password to `.e2e/qa-credentials.json`.
5. Start `next dev --port 3401` with the same environment.
6. Run the suite with `SMOKE_BASE_URL=http://localhost:3401` and the seeded handle
   and password.
7. Remove the account afterwards with `npm run e2e:teardown`, then `supabase stop`.

Pub Pal checks have these local limits:

- [Pub Pal setup](../../docs/PUB_PAL_SETUP.md#typed-chat-on-claude) owns provider selection.
  When typed chat uses ElevenLabs, its tool webhooks target the configured site.
  Local venue-card checks need those webhooks to reach the local server.
  Claude runs tools in process and does not have this webhook limit.
- **The `/pal` hand-off** opens `/pal/chat?ask=`, but under `next dev` React's
  double effect run cancels the ask before it is sent. A production build sends
  it.

## Limits the suite stays under

Production rate limits count every request from the runner's IP address.

| Route | Limit | The suite sends |
| --- | --- | --- |
| `/api/auth/handle-password` | 12 per 15 minutes | 1 |
| `/api/pub-pal/chat` | 20 per minute | 2 |
| `POST /api/plans` | 8 per minute | 1 |
| `/api/saved-pubs` writes | 8 per minute per handle | 2 to 3 |
