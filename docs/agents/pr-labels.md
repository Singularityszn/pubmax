# Pull request labels

Labels let people and agents find a pull request and see its state at a glance. `scripts/ci/pr-labels.mjs` owns
the label names, colours and descriptions.

## Set by the workflow

`.github/workflows/pr-labels.yml` sets these labels when a pull request opens, reopens, gets a push,
becomes ready for review, or changes its base branch. It removes them when they stop applying.
Do not set them by hand.

The size counts added plus deleted lines, including generated data. The size bands are defined in
`SIZE_BANDS` in `scripts/ci/pr-labels.mjs`. GitHub limits the file list to 3,000 files. The script warns
when the list is incomplete, and the automatic labels can then be inaccurate.
After the base branch moves, the size label can be stale until the next push or a hand-run backfill updates it.

- `data`: the pull request changes generated data.
- `migration`: the pull request adds or changes a file in `supabase/migrations/`.

## Set by agents

An agent sets one lifecycle label on its own pull request and moves it as the work moves.

- `pr:in-progress`: an agent is working on this pull request.
- `pr:ready`: every gate passed. The pull request waits for the captain to merge.
- `pr:needs-captain`: the pull request needs the captain's decision, or it is blocked.
- `pr:needs-julius`: the pull request needs the owner, or it is blocked.
- `pr:in-merge-queue`: the pull request is in the merge queue.
- `needs-deploy-step`: a migration must be applied at deploy. Set it beside `migration`.
- `security`: the pull request changes security.
- `performance`: the pull request changes performance.
- `dependencies`: the pull request changes dependencies.
- `needs-tests`: the pull request needs additional tests.
- `vouch:trusted`: the author is trusted.
- `takeover:blocked`: the takeover is blocked, with the reason in the pull request body.
- `takeover:in-progress`: a takeover lead is working on the pull request.
- `takeover:needs-julius`: the takeover is complete and the owner must decide.
- `takeover:ready`: the takeover is complete and can land when the gates pass.
- `via-triage:would-merge`: triage recommends the pull request for merge.
- `preview:web`: a web preview is available.
- `📱 Native Change`: the pull request changes native app behaviour.

Area labels say which part of the product a pull request touches. Set every one that applies.

- `social`: friends, crews and sharing.
- `plans`: Plan and nights out.
- `prices`: prices, Pint Drops and price data.
- `map`: the map, pins and the venue sheet.
- `auth`: sign-in, accounts and RLS.
- `push`: push notifications.
- `ci`: workflows, gates and tooling.

## Create or update the labels

Run this once after a label changes in `scripts/ci/pr-labels.mjs`. It is safe to run again. It updates the colour
and description of a label that exists and creates one that does not.

```sh
node scripts/ci/pr-labels.mjs sync Singularityszn/pubmax
```

To apply automatic labels to every open pull request, run:

```sh
node scripts/ci/pr-labels.mjs backfill Singularityszn/pubmax
```
