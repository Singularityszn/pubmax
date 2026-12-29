# CI runbook

GitHub Actions workflows live under `.github/workflows/`. CI owns the full
suite. A merge needs CI green on the latest commit. Before you push, run
`npm run verify:no-mistakes:changed`.

`CI check` collects every job in `ci.yml`. A [pull request](#what-a-pull-request-runs)
leaves the expensive checks to the mandatory merge queue. The queue checks
the commit that will land. It rejects any skipped job except the queue proof
lookup, which only runs on pushes to `main`.

## The required checks and the merge queue

Before 7 Nov 2026 GitHub required no check on `main`. Only 19 of the last 43
merged pull requests had green CI and green browser tests when they merged,
and `main` broke twice on 6 Nov. For about 9 hours every pull request then
failed its browser tests. So a merge needs green checks. The ruleset requires
four names, and all four are jobs in `ci.yml`:

| Required check | Job | What it is |
| --- | --- | --- |
| `CI check` | `check` | The aggregate. It needs every other job in `ci.yml`, reads their results and installs nothing. |
| `RLS session check` | `rls-session` | The RLS session tests. It needs only `Merge queue proof`. |
| `Security CI check` | `security` | zizmor, the npm audit guard, osv-scanner, gitleaks and Semgrep. It needs only `Merge queue proof`. |
| `Freshness check` | `freshness` | It detects a data change and then runs the freshness gate. |

`CI check` needs the other three, so it alone proves all of them (owner
decision, 5 Dec 2026). The other three keep their names only so the current
ruleset keeps matching. When the ruleset requires `CI check` alone, the names
`RLS session check`, `Security CI check` and `Freshness check` can leave the
ruleset. `Browser tests check` is not required.

Each check is one job where the work fits in one job (owner decision, 5 Dec
2026). The free plan runs 20 hosted jobs at once for the organization. With
about ten pull requests open, each job waited 8 to 22 minutes for a runner and
then ran for 1 to 8 minutes. Small PRs run review scope and related tests in `Freshness check`.
The production build runs TypeScript 6. `Lint and typecheck` validates the data. `Coverage` is a job of its own (24 Dec 2026): it runs
while the browser jobs finish, so `CI check` has no work left after the last
job. `RLS session check` and `Security CI check` need `Merge queue proof`, so each ends with the same
summary step as `CI check`. That step runs after a failed
step, so the job reports every result.

A summary fails when a job it needs failed or was cancelled. Cancelling the
whole PR workflow releases its jobs. Otherwise an old head can keep the
concurrency group while the replacement waits for the old summary. Merge
groups still report cancelled dependencies.
A job that its own `if` skipped passes, for example the law pins on a pull
request. A new job in `ci.yml` must be added to the
`needs` of `CI check`. `npm run lint:workflows` holds the summary to every
job in its workflow.

The browser law pins are part of `CI check`: a red pin fails the merge. They
run in every merge group and on a main push that no green merge queue run
proved. They do not run on a pull request. The page weight check runs with
them (`docs/PERFORMANCE_BUDGETS.md`, "The page weight check"). The same job
then holds every core screen on a phone to the screen rules, at normal and at
large text.

`Browser tests check` in `e2e.yml` covers the layout pins. It runs only on the
nightly or on a pull request with the `layout-pins` label, so other pull
requests hold no runner for it. It excludes the two full-suite jobs and
`nightly-failure-issue`. These jobs never run for pull requests. The summary
needs `Build the browser servers`, because the layout pins wait for it. That
job runs only on the nightly, and a skipped job passes.
The browser workflow excludes unrelated label events, as described below.

`ci.yml` also listens for `merge_group`. The queue tests each pull request on
top of `main` and the pull requests ahead of it. The pull request merge commit
may use an older base, so its checks cannot prove the queue commit. The general
change classifiers read `merge_group` as `code`, so those Linux jobs run in
full. Freshness checks the queue diff and runs its data checks only when data
changed.

The layout pins run in the nightly full suite. They also run
on a pull request from this repository while it carries the `layout-pins`
label. Adding the label cancels the older browser run and starts a new one.
Each later push runs the pins again while the label stays. The pins skip changes
with no screen code unless classification fails. Other label events skip every
job and use separate, non-cancelling runs. Their check names start with
`Not run for label - `, so they cannot replace the real browser checks.
`e2e.yml` does not start on merge groups or main pushes.

The queue moves `main` to the exact commit it tested. On a push the
`Merge queue proof` job checks whether the queue already tested that commit. It looks for a green
`merge_group` run of `ci.yml` for the pushed commit. When it finds one, jobs
that ran in the queue are skipped, except `Production build` and `Lint and typecheck`.
`Lint and typecheck` runs only its `Lint` step, to save the ESLint cache. The queue also runs a production build. The main push keeps `Production build`
only to save the Next.js build cache for later runs. It installs and builds only
while the cache for that day is missing. GitHub scopes
caches to their ref. Pull requests can restore caches from their own ref and
the base branch, but cannot restore caches from temporary merge queue refs.
The review scope step in `Production build` still runs because the queue does
not run it. When the proof finds no run, or the API call fails, the
proof-gated jobs run. The freshness gate does not run on a main push.
`npm run lint:workflows` holds which jobs run for each event.

`Coverage` merges coverage after successful unit shards. A pull request has no
shards. Every merge group runs all four and enforces the combined thresholds.

Security CI blocks merging through `Security CI check` and runs in the queue.
See [Security CI is blocking](#security-ci-is-blocking). Playwright runs with
`retries: 0` in CI too: `scripts/assert-playwright-gate.mjs` counts a pass on
retry as a failure (captain, 7 Nov 2026), so a retry only ran a failing test a
second time. Fix a flaky spec rather than re-running it.

### A failed merge queue job cancels its run

A merge group with one failed job cannot merge, so its other jobs only hold
runners. Each job that the queue runs has the step `Stop the merge queue run
after a failure`, except `Security CI check` and `CI check`. The step comes
after the failure evidence uploads. When an earlier step of the job failed in a
`merge_group` run, it cancels the run. The step runs for no other event: a pull
request and a manual run report every failed job.

GitHub then cancels the queued and running jobs. `RLS session check` and
`Security CI check` still run in full if they had not started, because a
required check reports on a cancelled merge group. `CI check` runs last and
fails, so the queue removes the pull request.

GitHub shows the job that failed as cancelled, because the cancel reaches it
before it ends. `gh run view --log-failed` prints nothing for such a run. To
find the cause, read the annotation `Failed and cancelled the merge queue run`.
It names the job, and that job has one red step. The run reports the first
failure only. A second fault in the same pull request shows when the pull
request enters the queue again.

The cancel call needs `actions: write`, so each job with the step sets
`contents: read` and `actions: write` for every event. `Security CI check`
gives its token to zizmor, so it has no stop step and keeps the read-only
token. When GitHub refuses the cancel, the step warns and the run finishes
every job. `npm run lint:workflows` holds the step, its place and the
permissions.

### The ruleset

The ruleset is a repository setting, not a file. A repository admin creates
it once, after the pull request that adds the summary checks has merged, so
that every pull request can report them. The merge queue is free for a public
repository owned by an organisation. No paid feature is used.

The template below limits speculative builds to one. Check the live settings
with `gh api repos/Singularityszn/pubmax/rules/branches/main` before sizing the queue.

| Setting | Value |
| --- | --- |
| Name | `main merge gate` |
| Target | the default branch (`~DEFAULT_BRANCH`, which is `main`) |
| Enforcement | active |
| Bypass list | empty. In an emergency an admin turns the ruleset off and back on, and says so. |
| Required status checks | the four checks above, each from GitHub Actions (integration 15368) |
| Require branches to be up to date | off. The merge queue tests the up-to-date result. |
| Merge queue | on |
| Merge method | squash |
| Build concurrency | 1 queue entry at a time. See the layout-job capacity above (captain, 9 Nov 2026). |
| Group size | at least 1, at most 5 |
| Wait for a minimum group size | 5 minutes |
| Grouping strategy | all entries must pass (`ALLGREEN`) |
| Status check timeout | 120 minutes. |

Create it with `gh`:

```sh
gh api --method POST repos/Singularityszn/pubmax/rulesets --input - <<'JSON'
{
  "name": "main merge gate",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "CI check", "integration_id": 15368 },
          { "context": "RLS session check", "integration_id": 15368 },
          { "context": "Security CI check", "integration_id": 15368 },
          { "context": "Freshness check", "integration_id": 15368 }
        ]
      }
    },
    {
      "type": "merge_queue",
      "parameters": {
        "merge_method": "SQUASH",
        "grouping_strategy": "ALLGREEN",
        "max_entries_to_build": 1,
        "min_entries_to_merge": 1,
        "max_entries_to_merge": 5,
        "min_entries_to_merge_wait_minutes": 5,
        "check_response_timeout_minutes": 120
      }
    }
  ]
}
JSON
```

Read it back with `gh api repos/Singularityszn/pubmax/rulesets`. A merge then
goes through the queue: `gh pr merge <number> --squash` adds a green pull
request to it, or use the "Merge when ready" button.

### A replaced merge group stops its run

The queue deletes the branch of a merge group when it removes or rebuilds the
group. GitHub does not cancel the run of that group. The run cannot merge, so
its jobs only hold runners. In each merge group, `Freshness check` runs
`scripts/ci/cancel-replaced-queue-runs.sh` as its second step. The script
lists the unfinished `merge_group` runs of `ci.yml`, then lists the
`gh-readonly-queue/` branches. It force-cancels each older run whose branch is
gone. A plain cancel would leave the required checks of that run to wait for
runners and report on a commit that no branch holds.

A branch exists before its run starts, and the script reads the runs first. So
a branch that is missing from the later list was deleted. The script cancels
nothing when a call fails, or when the branch list does not hold the branch of
its own run. It leaves every run that started after its own. The step has
`continue-on-error` and a time limit, so it cannot fail `Freshness check`.

A person who runs a queue run again after its group left the queue loses that
run when the next merge group starts. To study a failure, start `ci.yml` by
hand on a branch.

The cancel call needs `actions: write`, so the job sets `contents: read` and
`actions: write` for every event. To see what the script would cancel, run it
with `DRY_RUN=1`, `GITHUB_REPOSITORY`, a `GITHUB_RUN_ID` above the newest run
and `GITHUB_REF_NAME` set to a live queue branch.

## Runners

Jobs use GitHub-hosted `ubuntu-latest` by default.
The `MACOS_JOBS` list in `scripts/ci/workflow-runner-policy.mjs` owns the
macOS exceptions and their reasons. They run on the self-hosted `pubmax-mac` pool
(see "Self-hosted Mac runners" below):

- The `Performance budget` job of `performance.yml`. Its route budgets were
  measured on macOS. The workflow is disabled, and the pool has no runner for
  it (`docs/PERFORMANCE_BUDGETS.md`, "The full sweep is off").

The `PINNED_LINUX` list in the same file owns hosted Ubuntu image pins.
The layout pins and the nightly full-suite jobs use `ubuntu-24.04` (captain,
13 Dec 2026). The Mac pool was offline from 7 Dec 2026, and every nightly
waited about 23 hours for a runner and was then cancelled. Their specs were
proved on macOS glyph widths. Linux Chromium draws some lines a few pixels
wider: on 16 Oct 2026 four layout specs failed on `ubuntu-latest` (for example
7px short at 320px), and the full suite failed 19 more tests than the macOS
nightly. These jobs install Playwright's Chromium without `--with-deps`, so
they run no apt step. Their WebGL projects use SwiftShader and need no GPU. The
`RLS session check` job uses `ubuntu-24.04` on GitHub because that image has PostgreSQL 16.
`Browser law pins` also uses `ubuntu-24.04`. A hosted Ubuntu 26.04 image
updated only Microsoft's apt indexes and could not install Playwright's font
dependencies. The precise image provisioning fault is unknown. Playwright
supports both Ubuntu releases. The job keeps the full dependency installation
and all browser assertions.

Merge groups always run on GitHub-hosted Ubuntu. Contributor-controlled queue
commits cannot select a persistent self-hosted runner. `runnerPolicy` in
`scripts/ci/workflow-runner-policy.mjs` checks each job against its fixed
approved runner, so a variable-controlled route cannot restore that path.
The job commands, conditions and required check names stay the same.

GitHub's free plan runs about 20 hosted Linux jobs at once. Hosted macOS
jobs waited a long time in GitHub's queue, so the macOS jobs moved to the
`pubmax-mac` pool (captain, 6 Nov 2026). See
[The required checks and the merge queue](#the-required-checks-and-the-merge-queue)
for layout-job scheduling and capacity. The performance sweep once failed to
measure itself on a private repository's 2 vCPU runner; that is why it is
not on the pull-request path.

```yaml
# default
runs-on: ubuntu-latest
# the MACOS_JOBS list only
runs-on: pubmax-mac
# hosted runner for RLS session check and Browser law pins
runs-on: ubuntu-24.04
```

`npm run lint:workflows` checks runner selection and the macOS workflow fork
condition. It also checks that a workflow that runs on `pull_request` does not reference
`secrets`. Refresh workflows that open a review PR do not trigger on
`pull_request`, so a fork never receives their job token or a repository
secret.

### What a job installs

A runner image does not carry the tools a job needs. Each job that needs
them installs them:

- **Node 22** via `actions/setup-node`, which matches `engines.node` in
  `package.json`. Jobs that use npm caches restore them through
  `.github/actions/pubmax-job-local-caches`. See
  [Self-hosted Mac runners](#self-hosted-mac-runners) for cache setup.
- **PostgreSQL 16 and PostgREST 14** in the `RLS session check` job of `ci.yml`. The harness starts
  its own cluster with `initdb` (`scripts/rls/postgresHost.mjs` already looks
  in `/usr/lib/postgresql/16/bin`), so the job installs the `postgresql-16`
  apt package and the checksummed `postgrest-v14.16` static binary. It does
  not use a service container.
- **Playwright Chromium** with `npx playwright install --with-deps chromium`
  in the browser and performance jobs. On macOS `--with-deps` needs no
  system packages or `sudo`. See
  [Self-hosted Mac runners](#self-hosted-mac-runners) for browser cache setup.
- **zizmor, osv-scanner, gitleaks and Semgrep** in
  the `Security CI check` job of [`ci.yml`](../.github/workflows/ci.yml), which owns their
  versions and checksum pins.

PostgREST and the Security CI tools (zizmor, osv-scanner and gitleaks) install
through [`scripts/ci/install-pinned-tool.sh`](../scripts/ci/install-pinned-tool.sh).
The workflow step names the pins: version, release URL, sha256 and fallback.
The script selects an installation source in this order:

1. The cached release download. Each `actions/cache` step targets one verified
   asset file under `~/.cache/pubmax-tools`, rather than the directory.
   The file name and cache key include the tool name, version and sha256.
   The script uses the file only when its sha256 still matches.
2. The release download, with `curl --retry 8 --retry-delay 15
   --retry-max-time 300 --retry-all-errors --connect-timeout 30`. The script
   keeps it only when its sha256 matches.
3. A source that is not a GitHub release. zizmor installs from its PyPI wheel
   with `pip --require-hashes` and the wheel's sha256. osv-scanner and gitleaks
   build with `go install` at the pinned version through `proxy.golang.org`,
   checked against `sum.golang.org`, and the script then checks the version the
   binary was built from. PostgREST copies `/bin/postgrest` from a digest-pinned
   Docker Hub image with `--platform linux/amd64` for both pull and create.
   The script removes the container and checks the copied binary's sha256
   before installation. The step logs a warning when it uses a fallback.

If a download fails or its checksum differs, the script removes the unverified
file. A fallback installation leaves no release asset for `actions/cache` to save.
The retry window is bounded. Installation can still fail if all sources fail.

The `ubuntu-24.04` image ships PostgreSQL 16, so
the `RLS session check` job runs apt only when
`/usr/lib/postgresql/16/bin/initdb` is missing. Then apt runs with
`Acquire::Retries=5` and a 20 second timeout per request, so a stalled mirror
fails and apt retries. The step stops after 8 minutes.

Download retries do not change [the test retry policy](#the-required-checks-and-the-merge-queue).

`PW_PORT` still comes from `.github/actions/pubmax-playwright-port`. Each
hosted job has its own network namespace, so two jobs cannot collide. A Mac
place derives its port from its runner name, or takes `PW_PORT` from the
runner environment. The action gives one job a single port.

### Self-hosted Mac runners

runner-up serves this repository's Mac places under the label `pubmax-mac`.
Today the pool has one host place on studio-1. Two tart virtual machine
places will join it. A place runs one job at a time, as its own macOS user,
with no `sudo`. So a Mac job:

- **Keeps its caches in the job.** The action
  `.github/actions/pubmax-job-local-caches` clears `.ci-job-cache` in the
  job workspace and points npm and Playwright there. Each runner place has
  its own workspace, so concurrent jobs do not share these files. The cache
  action uses the same workspace-relative path on each place. Its key includes
  the runner OS, architecture and lockfile hash. The Playwright key also
  includes the installed Playwright version. Jobs restore caches on every
  event, but only successful runs on the `main` ref save a cache on a miss.
  A new lockfile or cache path starts with a cold cache. The small Tavily cursor is
  state rather than a dependency cache. Its scheduled and manual runs keep
  saving it to prevent repeated paid searches.
- **Installs Node with `actions/setup-node`** before any step that runs
  `node`. The place has no Node of its own. `Performance budget` records its
  start time with the shell for that reason.
- **Runs Playwright with one worker.** Without an explicit worker count,
  Playwright starts half the machine's cores. A hosted macOS
  runner gave one worker. studio-1 has 18 cores and would give 9, and four
  workers killed the single production server on 3-4 Oct 2026. Every Mac
  Playwright run passes `--workers=1`, or uses the prod-smoke config, which
  sets `workers: 1`.

The repository is public. The runner-up coordinator refuses jobs from forks
by default through its fork guard. This coordinator control is the runner
access boundary. The repository setting "Require approval for all outside
collaborators" adds a GitHub approval control. These controls sit outside
pull-request-controlled YAML.

No Mac job runs on the pull-request path. The performance budget runs on
`schedule` and `workflow_dispatch`. No workflow with a Mac
job listens for `pull_request_target`.

The layout pins skip a fork pull request. A skipped job counts as passed in
branch protection, so read such a pull request's screen changes by hand, or
push its branch to this repository and add the `layout-pins` label to run the
pins.

Browser jobs need no shared queue: one place runs one job at a time, and
each hosted Linux job is its own machine.
`scripts/ci/lint-workflows.mjs` holds the browser jobs to that.

### Install scripts and credentials

- **No dependency runs an install script by default.** `.npmrc` sets
  `ignore-scripts=true`. The `allowScripts` field of `package.json` lists
  every lockfile package that declares one:
  `true` runs it, `false` skips it, and `scripts/ci/install-script-allowlist.mjs`
  records why. Each job that installs dependencies runs
  `npm run deps:install-scripts` straight after `npm ci`. This rebuilds the
  `true` rows (today only `esbuild`). `npm run verify` fails when a new
  package with an install script has no row.
- **`ignore-scripts` also skips npm's `pre` and `post` hooks**, so
  `package.json` has none. `build`, `dev`, `start`, `validate-data`,
  `build:slim` and `export:data` name their own first or last steps.
- **No checkout keeps the job token.** Every `actions/checkout` sets
  `persist-credentials: false`. The refresh jobs push their review branch
  through `scripts/ci/with-git-token.sh`, which hands `GH_TOKEN` to git through
  the environment of that one step and writes it nowhere.
- **Every remote action is pinned** to a commit SHA with its tag in a comment.
  Dependabot's `github-actions` updater moves the pins, with a seven-day
  cooldown like the npm updater.

### Security CI is blocking

The `Security CI check` job of `ci.yml` runs zizmor online over `.github/`, the npm audit guard for every tracked npm lockfile, osv-scanner over every lockfile, Semgrep, and gitleaks.
The npm guard runs before OSV.
The [audit exception policy](rules/scripts-ci-gates-and-audits.md#an-audit-waiver-is-a-documented-exception-not-a-mute-button) defines when the guard requires a separate production-only audit.
It runs on pull requests, merge groups, pushes to `main`, Mondays, and manual dispatches.
The main ruleset requires `Security CI check`. Each scanner is a step of that one job. Scanner steps run after an earlier failure unless the job is cancelled. The job fails if any step fails.
zizmor uses `github.token`, the job token, rather than a repository secret.

osv-scanner fails a pull request only on an advisory that the pull request's
lockfile diff adds or changes (`scripts/ci/osv-gate.mjs`). It scans the base
copy of each affected lockfile too. A finding with the same lockfile, package,
version and advisory there is a warning. A merge group, a push to `main`, the
weekly run and a dispatch fail on every advisory. So a new advisory on a
package `main` already ships fails `main` once, not every open pull request. A
scanner error fails every event.

The workflow-level `env` block defines Git's HTTP low-speed limits for every job.
Git aborts an HTTP transfer when its speed stays below the configured threshold for longer than the configured duration.
These limits do not establish the cause of a checkout stall or prove that a scanner ran.

gitleaks scans a different range for each event:

| Event | Range |
| --- | --- |
| Pull request | Only the pull request's commits (`base..head`). |
| Merge group | Only the queue's commits (`base_sha..head_sha`). |
| Push to `main` | Only the pushed commits (`before..after`), including after a force push. When the previous head is all zeros, it scans the complete history of the new head. |
| Weekly run and manual dispatch | Every ref (`--all`), so a secret on any branch is still found. |

The range scan relies on earlier commits having been scanned when they arrived.
The job fetches the head and the available base together at depth 8. This
keeps short changes on large data branches cheap. If a shallow boundary lies
inside the range, Git fetches both ends at depth 24, then 100, then 300,
stopping as soon as the range is complete. If necessary, Git fetches the
full history of those endpoints. Every stage keeps the same scan range.

The first fetch gets three tries of up to 120 seconds. Each deeper fetch gets
three tries of up to 240 seconds. The job fails before the scan if a fetch
exhausts its tries or if history is still missing from the range.

The fetch and scan normally share 15 minutes. A pull request with at least 100 commits
gets 35 minutes for this step within the same 45-minute security job. The
312-commit price batch took more than 15 minutes to fetch and scan locally.
Git skips automatic maintenance in this temporary checkout to avoid repacking
the same data between fetches.

The weekly and manual runs read every commit, so they alone
get a 60-minute step limit and a 90-minute job limit. Their fetch also gets three tries.
`__tests__/securityCiGitleaksRange.test.ts` runs the step in a shallow clone.
A push to `main` once scanned every ref. A finding on an unmerged branch then
turned `main` red on every push, so the colour of `main` meant nothing. The
allowlists and their reasons are in `.gitleaks.toml`. One exact historical
finding that fits no allowlist shape goes in `.gitleaksignore`.

### Timeouts and job shape

Job `timeout-minutes` values in `ci.yml`, `e2e.yml`, and the Playwright jobs in `performance.yml` stay at the ceilings already set for those jobs (about 2× the p95 measured on the previous runners), with floors on the freshness gate (20 minutes) and `Coverage` (30 minutes). A summary check that only reads results stops after 5 minutes. Do not raise one to hide a slow hosted run; see `perf/AGENTS.md`. The `Security CI check` job uses fixed step ceilings (10, 15, and 45 minutes for zizmor, osv-scanner, and Semgrep) inside a 45-minute job. The weekly and manual runs get 90 minutes for the job, because [their secret scan](#security-ci-is-blocking) reads every commit.

Local Supabase Plan journeys runs as two Playwright shards on two runners, because one runner would make it the longest merge queue job. Local Supabase dogfood runs its smoke and its onboarding journeys on two runners. The onboarding journeys use `next dev`, so they do not wait for the production build that the smoke needs. Browser law pins fits in one job and keeps `--workers=1`. A second shard repeats the install and the build, so add one only when it shortens the longest job. [Self-hosted Mac runners](#self-hosted-mac-runners)
defines the worker limit for Mac jobs. [The required checks and the merge queue](#the-required-checks-and-the-merge-queue)
and [What a pull request runs](#what-a-pull-request-runs) define when the
layout shards run.

The three layout shards split their specs by measured time, not by count
(captain, 9 Nov 2026). Playwright's `--shard` cut the list into equal test
counts, and the slow map specs sat together in the third shard: it ran 11 to
18 minutes of tests while the other two ran 5 to 11. Each shard passes the
whole spec list to `scripts/ci/layout-pin-shard.mjs`, which picks its share
from `scripts/ci/layout-pin-durations.json` with the unit shards' rule (longest
spec first, each to the lightest shard). The recorded weights assign about
6 minutes of tests to each shard. A spec the durations list does not know
weighs the median.

Refresh the weights from one-worker macOS Playwright JSON reports:
`npm run ci:layout-pin-durations -- <report.json> [more reports...]`.
The updater sums each spec's result durations within each report, then takes
the median of those report totals. A partial rerun therefore does not add
another run's cost to a spec's weight. Only existing entries are updated.
Specs absent from every supplied report keep their previous weights.

The eight nightly Chromium shards also split by measured time. Each shard
lists the chromium project with `playwright test --list`, and
`scripts/ci/full-suite-shard.mjs` picks its specs from
`scripts/ci/full-suite-durations.json` with the same rule. Refresh those
weights with `npm run ci:layout-pin-durations -- --durations
scripts/ci/full-suite-durations.json <report.json> [more reports...]`.

The nightly full suite separates plain Chromium shards from the WebGL and
keyless projects. The [browser workflow](../.github/workflows/e2e.yml) owns
the shard matrix and project lists. No shard builds the app. Each one serves
the build that `Build the browser servers` made, as
[The nightly full suite](#the-nightly-full-suite) describes. These jobs use
the worker limit defined above.
The nightly also runs the three layout-pin jobs without quarantine exclusions.
[The nightly full suite](#the-nightly-full-suite) owns its timing and
quarantine exclusions.

Each workflow has its own concurrency group. A newer pull request head supersedes that pull request's older runs of the same workflow, so rerun the latest workflow run for the current head. The nightly browser suite, manual dispatches and merge queue runs each get a separate concurrency group (`run-<run_id>`). Main pushes and scheduled runs of `ci.yml` also get a group of their own. GitHub keeps only one waiting run per group, so the old per-ref group dropped waiting main pushes. There is no repo-wide group and no shared browser queue.

`ci.yml` starts lint, `production-build` (with the TypeScript 6 check) and the
four unit shards at once. None of them reads what another makes: the build and
the unit shards build their own data. Before that day the build waited for
lint, which put the two end to end on the slowest chain, and the suite ran in
two shards that finished up to 3 minutes apart. Each shard runs
`npm run coverage -- --without-postgres` on its share of the suite with
coverage thresholds off and writes a Vitest blob report. `Coverage` runs
after all four shards. It merges the blobs with
`npx vitest --merge-reports=blob-reports --coverage` and enforces the
thresholds in `vitest.config.mts` over the whole suite. So CI runs the unit
suite once, not once in the shards and again for coverage.

### The nightly full suite

The full suite and layout pins run on the nightly. The full suite never runs
on a pull request or a push to `main`. A `schedule` starts it at 02:30 UTC on
`main`. GitHub can start a schedule hours late. That is acceptable, because the
nightly jobs run on hosted runners and hold no shared machine. A
`workflow_dispatch` runs the same jobs on any branch:
`gh workflow run e2e.yml --ref <branch>`.

The nightly builds the app once. The `Build the browser servers` job runs
`scripts/e2e/build-playwright-servers.ts`, which builds the normal and keyless
production servers with the environment `playwright.config.ts` gives them. It
uploads each build as an artifact of the run. Every full-suite shard and every
layout pin then waits for that job, unpacks the build with
`.github/actions/pubmax-e2e-prebuilt` and sets `PW_PREBUILT=1`. Playwright then
only starts each server. When every job built its own copy, three builds ran
at once for the whole night. On 22 Nov 2026 the static
pages took more than Next's 60 seconds each, and every web server timed out
before a test ran.

A pack holds the build directory without its cache, and the other ignored files
the build wrote. It does not hold `public/data`. The build wrapper restores
`public/data` from `HEAD`, so a checkout of the same commit serves the same data
packs. Each pack names its commit, and the action refuses a pack from another
commit. A pull request has no such build, so its layout pins still build their
own server. If the build job fails on the nightly, the shards are skipped and
the layout pins build their own.

The `nightly-failure-issue` job reports a failure or cancellation in the build,
a full-suite shard or a layout pin on `main`. This includes timeout cancellations.
GitHub gives a cancelled job's `needs` result as `failure`, so the report links
to each job and lists its own conclusion from the run. A run where no job failed but one was
cancelled says that it was cancelled.
A dispatch on any other branch is a check of that branch and reports nothing.
The job comments on an open issue with the exact title "Nightly full browser suite failed".
If no open issue has that exact title, the job creates one.
The job uses the run's own `GITHUB_TOKEN` and needs no configured secret.
Close the issue when the nightly is green again.

`e2e/full-suite-quarantine.txt` lists the known-red tests that both full-suite
jobs exclude with `--test-list-invert`. Each block needs a comment with a
`Singularityszn/pubmax` tracking issue link. A blank line ends the block.
`npm run gate:e2e-skips` rejects a test line without that link or an existing spec.
Delete the lines in the same pull request that fixes the test, then close the issue.
The law-pin and layout-pin jobs do not read the list. When eligible, these jobs
still run every test they name.

A failure outside the list makes the nightly red. Tests affected by
[#2630](https://github.com/Singularityszn/pubmax/issues/2630) use `capturePage` from
[the screenshot helper](../e2e/helpers/paintedFrame.ts).
Its doc comment defines the wait and its readiness limits.

### The freshness gate

The freshness gate measures how old the data is, not the code a pull request
changes. On every pull request it went red when a dataset passed its age
budget, whatever the pull request held: 11 pull request failures and 22 `main`
failures from 3 to 7 Nov 2026. So it runs only where data can have changed
(captain, 7 Nov 2026). It is the `Freshness check` job of `ci.yml`. It runs:

- every day at 07:47 UTC, and by hand (`workflow_dispatch`);
- on a pull request or merge group that changes a file under `data/` or `public/data/`;
- before every production release, through the
  [gated API deploy](DEPLOYMENT.md#gated-api-deploy).

The job starts on every pull request and merge group so `Freshness check` always reports.
Its first steps detect data changes before the freshness steps run.
For pull requests, it compares the merge commit with its first parent and fetches two commits.
For merge groups, it fetches and compares `base_sha` and `head_sha` from the event.
Scheduled runs and manual dispatches always run the freshness steps.
A failed detection fails the check, so it never reads as "no data changed".
A push to `main` does not run the job. There is no workflow-level path filter.
A scheduled failure posts through `alert-on-failure.yml`.
`npm run verify` still runs `npm run check:freshness` locally.

The job installs Node without the npm cache or the application dependencies.
Both scripts use only Node built-ins. The first checks committed candidate
artifacts. The second reads production store observations through
`https://pubmaxxing.com/api/freshness`. The `Freshness check` job of
`.github/workflows/ci.yml` defines the scheduled commands. The pre-deploy workflow runs the same checks
for the selected release commit.

If the production check receives an HTTP error, it fails and reports the status.
It includes the `x-request-id` header when the value has UUID format.
See the [freshness endpoint contract](WAYFINDER_LIVE_DATA.md#get-apifreshness)
to correlate that ID with the server log.
It also includes `x-vercel-id` and `x-vercel-error` when their values pass the checker's format validation.
The Vercel ID supports correlation when no application request ID is available.
These headers alone do not establish the cause of the HTTP error.

### Unit test shards

A shard cannot finish before its slowest test file. Vitest gives each file to
one worker and does not divide the tests in a file. So a test file that grows
past about 90 seconds on CI is split by topic. The parts share their setup
through a helper in `__tests__/helpers/`. The plan generation route tests
(499 seconds) and the pub website amenities runner tests (423 seconds) were
split this way on 2 Nov 2026.

The shards share out the files by measured time, not by count (captain,
2 Nov 2026). Vitest's own `--shard` cuts the files by a hash of their path
into equal counts, and on CI run 41468260511 one shard held 1,052 seconds of
tests while the others held 532 and 622. `vitest.config.mts` now uses
`scripts/ci/vitestShardBalance.mjs`, which places the longest file first, each
on the shard with the least time so far, from the per-file times in
`scripts/ci/vitest-shard-durations.json`. A file the list does not know weighs
the list's median, so a new test still runs. Every shard computes the same
split, so each file runs exactly once.
Refresh the times about once a month, or after a large change to
the suite: run `npm run coverage -- --without-postgres --reporter=json
--outputFile=<scratch>/unit.json`, then `npm run ci:shard-durations --
<scratch>/unit.json`. Only the relative sizes matter, so a local run is enough.

The `unit` project in `vitest.config.mts` runs on worker threads
(`pool: "threads"`), not on one process per file. About 40% of the suite's time
is the start-up of each of its 1,925 files, and a thread starts faster than a
process. Four hosted runners each ran both pools on one shard (probe runs
52156553853 and 52159066146). Threads cut a shard by 5% to 9%, about 22
seconds. The test count and the coverage figures did not change. The peak
memory of a shard rose from about 2 GB to about 4 GB of the runner's 16 GB.

Two projects keep one process per file.

- The `postgres` project prepares the migrated database once per run. Each
  suite gets an isolated cluster. A supplied RLS template takes precedence.
- The `process` project runs the suites in `TIMEZONE_SUITES` (`lib/timezoneSuiteFence.mjs`). A thread
  holds a copy of `process.env`, so a test that sets `TZ` on a thread keeps the
  time zone of the host and passes without a check of its subject. The lint
  rule `timezone-suite/process` refuses that assignment in every other test
  file.

The two publication suites also stay on processes, the default pool. Three
other settings were measured and rejected: `--no-isolate` failed 120 files, the
`vmThreads` pool failed 91, and keeping Vitest's transform cache between runs
saved about 4% of a shard before its restore cost.

Locally, `npm run verify` runs `npm run coverage -- --without-postgres` and
then `npm run test:rls`, so each PostgreSQL suite runs once. The suites
`--without-postgres` excludes are the closed list in
`scripts/rls/postgresSuites.mjs`.

Data validation runs in `Lint and typecheck`, for every change scope and even
when lint fails. It runs `npm run validate-data`,
the same data gate `npm run verify` starts with, with
`PUBMAX_VERIFY_COMMITTED_DATA=1`. No builder rewrites a committed pack, so the
step checks the packs as they ship. It first runs `npm run build:venue-details`,
which writes only the gitignored venue detail files.

The lint-and-types job and `npm run verify` both run
[`npm run typecheck`](../package.json). It runs `next typegen` first, so the
`typedRoutes` link types exist, then the TypeScript 7 native `tsc`. The
`Typecheck (TypeScript 6)` step of `Production build` (captain, 2 Nov 2026) runs
`next typegen` and then checks the same full tsconfig with the TypeScript 6
bridge compiler, `node node_modules/typescript/bin/tsc --noEmit`. It took 2:15
to 5:38 on hosted runners, so it runs beside lint rather than after it, and
beside the build in the same job. Next resolves
that TypeScript 6 compiler API at build time; see
[`next.config.mjs`](../next.config.mjs) for why both exist. `npx tsc` resolves
to TypeScript 7, so call the TypeScript 6 compiler by its path. Because this
check covers every file the build's own check covers, the CI build skips its
copy; see [Build cache and type check](#build-cache-and-type-check).

### Checks that run side by side

`Lint and typecheck` starts its five checks at once as background steps: the
cached lint, the uncached page lint, the source gates, the type checks and data
validation. None of them reads a file that another one writes. `Wait for every
check` holds the job until all five end, and the job fails when any of them
failed. One failure does not stop the others, so a run reports every failure.
The checks share four cores, so the gain is largest when the ESLint cache is
cold. Measured on 26 Dec 2026: 317 s to 220 s with a cold cache and 114 s to
109 s with a warm one. Memory peaked at 8.7 GB of the 16 GB.

### Build cache and type check

Next.js 16 keeps Turbopack's build work in `.next/cache` (`turbopackFileSystemCacheForBuild`, on by default). A hosted runner starts empty, so before 2 Nov 2026 every `Production build` was cold and wrote a cache that no run read. The job now restores `.next/cache` before `Build` with `actions/cache/restore`, keyed on the runner OS, the `package-lock.json` hash and the UTC date. A pull request restores the newest cache that a push to `main` saved for the same lockfile. Only a push to `main` saves one, with `actions/cache/save` after `Build`, and only when no cache for that day exists yet, so `main` saves at most one a day. A `main` push that the queue proved only asks whether that cache exists, and it skips the install and the build when it does. A cache is about 500 MB, and the repository has 10 GB of cache space, emptied least recently used first; a cache per push (12 to 32 a day) could have pushed out the nightly Tavily cursor that `tavily-london-nightly.yml` reads once a day. A pull request never writes a cache that `main` reads. A lockfile change starts a new cache line, and the first build after it is cold. The measured gain and the next levers are in [`docs/plans/CI_SPEED_PLAN.md`](plans/CI_SPEED_PLAN.md).

Vercel runs `npm run build:vercel`. After `next typegen`, native TypeScript 7
checks the app and generated routes with `tsconfig.build.json`. Only a successful
check starts `next build`. A direct Vercel build outside that script keeps the
built-in TypeScript 6 check.

Local and CI builds leave type checking to separate commands. The changed-file
verifier checks edited files and direct importers. Pull requests run
`npm run typecheck` with TypeScript 7. The merge queue runs TypeScript 6 on
`tsconfig.json`, which includes every app file and uses the same compiler options.
A type error fails the check and its summary, `CI check`. See
[The required checks and the merge queue](#the-required-checks-and-the-merge-queue).

`Typecheck (TypeScript 6)` and `Build` start at the same time as background
steps. `Wait for the type check and the build` holds the job until both end,
and the job fails when either failed. Each keeps its own log. The two cannot
share a checkout: `next build` deletes `.next/types` and writes it again, and
the data builders rewrite packs that TypeScript imports, so the type check could
read a missing or half-written file. `Copy the checkout for the type check`
makes a second working tree of the same commit in `../typecheck`, outside the
workspace, with a link to the installed `node_modules`. `next typegen` and the
type check run in that copy. The build writes nothing in the copy or in
`node_modules`. On a runner, the copy and the checkout held the same files
after `next typegen`, apart from `.next/cache`, which the type check does not read.

The runner has two physical cores, so each step is slower beside the other, but
the pair ends sooner. Measured on 27 Dec 2026 on three runners, with every
order on each runner: 285 s one after the other and 229 s side by side. Memory
peaked at 11.2 GB of the 16 GB, against 7.7 GB before. A third variant gave
each step one physical core with `taskset` and took 214 s. The job does not use
it, because it holds the build to one core after the type check ends.

### ESLint cache

ESLint took about 3 minutes of `Lint and typecheck` on every run. The `Lint`
step runs `eslint --cache --cache-strategy content` with its cache in
`node_modules/.cache/eslint`. A pull request restores the newest cache that a
push to `main` saved. Only a push to `main` saves one, so a pull request never
writes a cache that `main` reads. A proved `main` push skips the type checks
and data validation but still runs the cached `Lint`, to save the cache.

The cache stores one result per file, keyed on the file's content and the
config. Two fences read other files. The router cache fence follows every
module a page imports, and the env fence reads `.env.example`. So the cache key
also hashes the lockfile, `eslint.config.mjs`, `lib/**/*.mjs` and
`.env.example`, and `Lint the pages without the cache` lints the pages under
`app/` again. Measured locally on 5 Dec 2026: 137 s with no cache, 131 s cold and
8 s warm. The uncached page pass adds 20 s. Local `npm run lint` stays uncached.

### What a pull request runs

A pull request runs the focused checks in the table below. Its jobs start at
once: `Merge queue proof` runs only on pushes to `main` (24 Dec 2026). Before
that, every other job waited for a runner to finish a 4 second lookup. In 105
runs that took 3.3 minutes or more in one run out of four.

The heavy checks wait for the merge queue, so `CI check` first confirms that
`main` requires an `ALLGREEN` merge queue and all four required GitHub Actions
checks. It fails when a rule is missing or when it cannot read the rules after
three tries. Restore the ruleset, then re-run the job.

A stacked PR, whose base is another branch, takes the same path. Its code
reaches `main` only inside a PR to `main`, and the queue runs every check on
that commit.

### Merge a stack in one queue run

Never send a stack through the queue one PR at a time. Each layer then waits for a
new base, new checks and its own queue run. Fold the stack into its bottom PR:

1. Get the captain's word for every PR in the stack. Check that each one has a
   finished review and green checks on its latest commit.
2. Start at the top. Merge each PR into the branch below it with
   `gh pr merge <number> --merge`. Only `main` has the queue, so this is immediate.
   Do not squash: the branch below would lose the shared history and conflict.
3. Merge `main` into the bottom branch. Rebuild generated data. Never merge it by hand.
4. List the folded PRs in the bottom PR's body. Run
   `npm run verify:no-mistakes:changed`, push, and wait for green checks.
5. Queue the bottom PR once.

`main` gets one squash commit, so the layers can only be reverted together. Keep a
layer with a migration, auth, RLS or money change out of the fold and merge it alone.

A PR keeps security, freshness, data validation, review scope, lint
and TypeScript 7 under their usual file rules. The `Freshness check` job
reviews the PR and reports test growth. It compares the PR merge commit with
its first parent to select changed tests, tests that import changed code
and tests that name changed paths. Every PR also checks the committed map.

When the selected tests take at most a minute of measured time, the same
runner installs dependencies and runs the tests. Otherwise three runners
share the tests according to `scripts/ci/vitest-shard-durations.json`.
Only an explicit single-runner decision skips all three. A missing decision
keeps all three runners.

Count the runner requests for each PR separately from elapsed time. A small
selection uses five jobs in this workflow. These are freshness, lint and
types, RLS, security and the final CI check. A split selection adds three
test jobs. Queue time can change even when the selection stays the same.

The 20-minute Freshness limit covers the whole job once a runner starts.
Each step shares the remaining time. The step limits stop a stalled command
early. They do not reserve time or extend the job. A timeout fails the PR.
If this job runs long, compare the queue wait with the times for checkout,
review, feed validation, install and tests. If the tests alone take more
than a minute, check the selected files against the measured shard times.
Refresh the times with the [shard instructions](#unit-test-shards)
when a suite absorbs other files. Use the same files on each side when
comparing the change. The set selected by the PR can change with the diff.

Code PRs exercise the permission matrix and
session policies against disposable PostgreSQL. Changes to the database,
its harness or its PostgreSQL tests run all the database proofs.

The mandatory merge group runs the production build, TypeScript 6, all
unit shards with coverage, every database proof, both local Supabase jobs
and the browser law pins. A PR result cannot serve as proof for
the push to `main`.

`Classify the change` compares the PR merge commit with its first parent:

- **docs**: every changed file is under `docs/` or ends in `.md`.
- **data**: every changed file is docs or data, and at least one is data (`data/**/*.json`, `data/**/*.jsonl` or anything under `public/data/`). The harvest ledgers under `data/uk_prices/` are JSON Lines.
- **code**: anything else. That includes an empty diff, any other file under `data/`, every `.github/` file that is not Markdown, and every event that is not a pull request. A push to `main` always gets the `code` scope. The [browser job schedule](#timeouts-and-job-shape) controls which browser jobs run.

The diff runs with `--no-renames`, so a file moved counts under both its old and its new path. A pull request that moves `lib/` code into `docs/` reads as code, not docs.

PRs skip the unit matrix and browser jobs before they reserve runners. The
four required checks still report. The other jobs skip individual steps by
scope. `npm run lint:workflows` holds which jobs and steps run.

The layout pins also skip whole to avoid holding a runner (owner decision, 17 Oct 2026). A job that starts only to skip its steps still holds a runner. Before the Mac pool migration, three layout shards per pull request filled the hosted macOS queue. Docs-only pull requests waited up to 53 minutes for a job that then ran for 1 minute. In `e2e.yml` one Linux job, `Change scope`, runs the classifiers. `Browser layout pins (1/3)`, `(2/3)` and `(3/3)` are three named jobs that need it. When `Change scope` succeeds and `Classify the layout change` outputs `none`, GitHub skips all three jobs without starting a runner. If `Change scope` fails, the layout jobs run for events eligible under [The required checks and the merge queue](#the-required-checks-and-the-merge-queue). This preserves layout checks when classification fails, because a skipped job passes its summary. The three jobs share one step list through a YAML anchor and differ only in `LAYOUT_SHARD`.

The layout scope uses a denylist (captain, 23 Oct 2026). A pull request reads `none` only when every changed file belongs to these categories:

- Unit tests under `__tests__/`.
- Data files under `data/` or `public/data/`.
- Database migrations and rollbacks under `supabase/migrations/` or `supabase/rollbacks/`.
- Files under `docs/` and Markdown files ending in `.md`.
- Files under `scripts/` except `scripts/e2e/canonical-price-server.ts`. The registered web first-run journey directly starts that fixture for its fixed-time price checks.
- API-only files under `app/api/` and JavaScript or TypeScript `route` handlers under `app/` that render no page.

Every other changed file reads `ui`. Eligible events then run all three layout jobs. This includes every `lib/` module, components, pages, styles, browser specs, helpers, fixtures, and workflows. The Playwright port action, configuration, `package.json`, lockfiles, and unknown paths also read `ui`.

An empty diff and every event other than a pull request read `ui`. The [browser job schedule](#timeouts-and-job-shape) controls which jobs run for each event.

| Check on a pull request | docs only | data only | code |
| --- | --- | --- | --- |
| CI / Lint and typecheck: lint and both TypeScript 7 checks | skipped (ESLint reads no `.md`) | run (a JSON pack can be imported by TypeScript) | run |
| CI / Lint and typecheck: data validation | runs | runs | runs |
| CI / Freshness check, review scope and test growth | runs | runs | runs |
| CI / Related tests | Freshness runs small selections. Three runners share larger selections. | same | same |
| CI / production build, TypeScript 6, unit shards, coverage, local Supabase jobs and browser law pins | not run on pull requests (merge queue) | same | same |
| CI / CI check (required) | reports | reports | reports |
| Browser tests / Change scope | runs only with the `layout-pins` label (Linux, classifier only) | same | same |
| Browser tests / layout pins (1-3/3) | skipped, no runner | skipped, no runner | follows the [layout-job schedule](#the-required-checks-and-the-merge-queue) and layout scope above |
| Browser tests / full suite | not run on pull requests (nightly and dispatch only) | same | same |
| Browser tests / nightly failure report | not run on pull requests (nightly on `main` only) | same | same |
| Browser tests / Browser tests check | runs only with the `layout-pins` label | same | same |
| CI / RLS session check | reports, test steps skipped | reports, test steps skipped | runs the tests |
| CI / Security CI check (zizmor, osv-scanner, gitleaks, Semgrep) | runs | runs | runs |
| CI / Freshness check: change detection | runs | runs | runs |
| CI / Freshness check: data checks | run only if a Markdown file under `data/` or `public/data/` changed | run | run only if a file under `data/` or `public/data/` changed |

For unrelated label events, the [browser workflow exception](#the-required-checks-and-the-merge-queue) overrides the Browser tests rows in this table.

The related tests include fences that read the very file a pull request changed, such as an `AGENTS.md`, a pack or `data/freshness_registry.json`. A unit test that reads data without naming the file waits until the merge queue, which runs the full unit suite. The [browser job schedule](#timeouts-and-job-shape) controls browser coverage.

### Prove the runner

To see which place ran a Mac job, read the job log's "Runner name" line, or
list the jobs of a run:

```sh
gh api repos/Singularityszn/pubmax/actions/runs/<run-id>/jobs --jq '.jobs[] | [.name, .runner_name, (.labels | join(","))] | @tsv'
```

## Scheduled work split

| Job | Plane |
| --- | --- |
| What's-On bounded + official events refresh | Vercel `GET /api/cron/refresh-whats-on` (primary) |
| Weather cache PR | `weather-refresh.yml` |
| Heritage facts PR, monthly (Wikidata + Historic England + offline historic index rebuild and freshness stamp) | `heritage-refresh.yml` |
| London Tavily pass PR | `tavily-london-nightly.yml` (see `docs/TAVILY_LONDON_NIGHTLY.md`) |
| Page weight of every budgeted page: the gate in every merge group, an early warning on pull requests that change browser code | `ci.yml` (`Browser law pins`), `speed-score.yml` (`Page weight and speed score`) |
| Full performance sweep (disabled) | `performance.yml` |
| Speed score against the base (pull requests) and of the live site (deploys) | `speed-score.yml`, `prod-smoke.yml` |
| Freshness gate, daily | `ci.yml` (`Freshness check`) |
| Security CI, Mondays | `ci.yml` (`Security CI check`) |
| Production uptime, every five minutes | `uptime.yml` (alerts through `alert-on-failure.yml`) |
| Layout pins + nightly suite | `e2e.yml` |

The weather refresh reuses `weather-cache/latest` and its open review PR.
Later runs add refreshed snapshots to that PR instead of creating daily branches.
The captain approved this PR route to land the refresh on `main` through the
required checks. The job never writes directly to `main`. An unchanged snapshot
causes no commit or push.

Weather publication uses an explicit Git push lease against the fetched branch
commit, or an empty lease when the branch does not exist. If the remote branch
changes, appears, or disappears before publication, the push fails before PR
handling. This prevents a concurrent merge and branch deletion from recreating
the old branch history.

If the repository does not let GitHub Actions open pull requests, the weather
and What's-On refreshes still push their review branch. They log the branch link
as a warning and the run stays green. Open that PR by hand. The setting is in
Settings, Actions, General: "Allow GitHub Actions to create and approve pull
requests". Only the captain changes it.

See also `docs/CRON_PLANE_RUNBOOK.md` and `docs/teach.md` (local pre-push hook).
