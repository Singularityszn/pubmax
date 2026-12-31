# PubMaxxing

PUBMAXX exists so anyone can be the mate who gets everyone together.
When you make a product decision, ask whether it helps someone get their friends round a pub table.
Read the [product vision](docs/factory/vision.md) for the reasons and limits.

PubMaxxing (pubmaxxing.com) is a price-aware London pub-crawl planner. It is one Next.js 16 app (App Router,
React 19, TypeScript) with a MapLibre 3-D map, Supabase, and a Capacitor shell for iOS and Android.

## What we never compromise

1. **Honest prices.** Every price keeps its source and date internally. The interface shows the price without
   source attribution. A city with no prices says so. AI never invents a price, opening hours or pub lore,
   except that a pub with no recorded price shows its borough or zone estimate as its price.
   Heritage and plan answers fail closed.
2. **Speed.** Time to the first priced pin on a phone is the metric. Performance ceilings come down, never up.
   Raising one needs the measured figure and the captain's word. See `perf/AGENTS.md`.
3. **Nothing is fetched without permission.** `lib/harvest/sourcePolicy.ts` is the fence in front of every
   harvested URL. No caller passes it a URL of its own.
4. **Drinkers never pay.** First revenue comes from venues. A referral is a mark of honour, never a feature
   (`lib/referrals.ts`). The Year in Pints wrap is free forever. The full anti-goals are in
   `docs/factory/vision.md`.
5. **Launch first.** Until launch, do not add a page, API route or migration that the launch plan does not need.

## A note from the captain

Speed, performance, design and customer onboarding decide every change. Fight scope creep. Find the smallest
change that makes the correct behaviour obvious. Do not keep complexity because it exists. If a rule here fights
the task, say so and ask before you break it.

Read `docs/working-with-karan/` (`SOUL.md`, `VOICE.md` and `USER.md`) for how the captain works and what his phrases mean.

Before a decision about what the product does, how it looks or what it defends, read the principles for it:
[`PRODUCT.md`](PRODUCT.md), [`DESIGN.md`](DESIGN.md) or the threat model in
[`docs/SECURITY_POSTURE.md`](docs/SECURITY_POSTURE.md). Follow them over your own idea of how an app like this works.

## Words

Use the terms in `CONTEXT.md`. **Captain** is the owner. **You** is the agent. **Pint Drop** is a price a person
logged. **Plan** is a night out with stops. **Pal** is the Pub Pal assistant.

## Ways to hurt yourself

1. **Writing to production.** Preview deployments use the production Supabase project. A signed-in preview test
   writes production data. Never run a schema experiment against a shared database.
2. **Applying a migration.** Agents ship SQL with a rollback beside it. An agent applies one migration only on the
   captain's explicit "apply <n>", and a separate agent verifies it. Only the captain decides a deploy. See
   `supabase/AGENTS.md`.
3. **Killing by pattern.** Never `pkill` or `killall`. Stop only a PID you started. Use a private port.
4. **Sharing `.next`.** A concurrent `next dev` and `next build` corrupt `.next`. For production QA, build and
   serve with the same private `NEXT_DIST_DIR`, such as `.next-prod`.
5. **Fetching around the fence.** No script or route fetches a harvested URL without `sourcePolicy`.

## Hit every surface

A change that works on the path you tested is often missing elsewhere. Before you call UI work done, say which
of these applied:

- **Widths:** 390, 768 and 1440. Large text. Light and night theme.
- **Shells:** web, iOS (Capacitor), Android.
- **People:** signed out, signed in, a new account.
- **Places:** London, a city with prices, a city with no prices.
- **Doors:** the map, the venue sheet, Plan, Pal, a shared link. A way in needs a way out.
- **Copy:** `docs/VOICE.md`. Tokens and primitives: `docs/DESIGN_SYSTEM.md`. Tests fence both.

## Dev

- Read a local skill with `npm run --silent agent:skill -- <name>`. Use the exact name.
  Check `.agents/skills` in the project first. Shared skills such as `asd-ste100` and `code-review`
  live under `~/.agents/skills`. Use the host catalog only if both lack the skill.
- In zsh, quote literal paths and URLs. Use `find` for optional files. An unmatched wildcard stops the whole command.
  Save the exit code in `rc`. Assigning to `path` changes `PATH`, and `status` is read-only.
- Read the current file before editing it. Use `&&` when a later command needs an earlier step to succeed.

- When you resume an interrupted task, check the latest request, your local changes, current `origin/main`
  and any linked PR before installing packages or starting a build. Confirm which requirements the code
  already meets. A merged PR can cover only part of the task. Continue the remaining work, including any
  requested verification. If everything is complete, report the evidence and leave local work intact.
- In your own worktree, run `node scripts/check_node_modules_fresh.mjs` before repeating a successful install.
  Reuse the install only if the check passes and the dependency files and Node version have not changed.
  The check compares lockfiles. Install again if the check fails, packages are missing or you need a clean install.
  Run `npm ci --prefer-offline` for a clean install. Then run `node scripts/ci/install-script-allowlist.mjs`.
  Never share `node_modules` between worktrees.
- `npm run dev` runs with no secrets: in-memory stores and grounded structured-only heritage answers.
  `.env.local` adds Supabase and model keys. See `.env.example`.
- Consult `.agents/skills/verify-pubmax/SKILL.md` before answering a question about the project's browser or proof conventions.
  This includes where to put a temporary browser script and how to build and serve a capture, even when you know the answer.
  Use the same guide for browser interactions, captures and evidence. Follow `e2e/AGENTS.md` to drive the app.
  If the immediate task is to run a module, resolve an import or find matching tests, solve that setup step without the guide.
  Node resolves imports from the script's directory. Run temporary scripts from the checkout's ignored `artifacts/` folder.
- Do not commit `next-env.d.ts` or tooling churn. A build or `validate-data` restamps
  `public/data`. Unless your change rebuilds data on purpose, run `git restore public/data` before you stage.
- Change `allowScripts` only with its reason in `scripts/ci/install-script-allowlist.mjs`.

## Verifying

- To reproduce PR scope checks, run `node scripts/check_review_scope.mjs --base <base> --head <head> --ci-commits --target <target-ref>`.
  Use the event revisions and fetched target branch. A net diff can hide an earlier CI repair.

- For changes that add or edit venue, price or other harvested data, require four checks: independent location evidence for each venue match (never name or domain alone); drink and serving evidence for each price (a half, bottle, add-on or non-pint serving never supplies a pint price); identical output from two rebuilds of the same source; and a browser sample that reads the generated output as a visitor sees it. Source permission and age handling stay with their existing owners.
- Before you push, run `npm run verify:no-mistakes:changed`: the lint, typecheck and tests that your change reaches.
- Do not run `npm run verify` or the full suite locally unless asked. CI owns it, and a merge needs CI green on
  the latest commit.
- Run long commands in the background while you do independent work. Keep the task or session ID.
  In Claude Code, set `run_in_background` on Bash. Read the result when the task notification arrives.
  In Codex, if a command returns a session ID, use `write_stdin` with empty input to collect its result.
  Check the exit status. Do not start a second shell to poll a log or PID with `sleep`.
  For CI, use the pull request watch when available. Do not sleep between status checks.
- A red check is fixed at its source. Rerunning a red job does not fix a flaky test. Fix a flaky test without
  test-runner retries or skips. If the fix is outside your task, file it with the evidence and tell Firstmate.

## Tests

- A fix needs proof in the PR's Verification section: a repro, a temporary test, a trace or captures. Proof
  is not a permanent test. "Tests kept: none" is normal.
- Keep a new test only if it catches a realistic regression that existing checks miss AND (users would hit it
  and we would drop work to hotfix it, or it guards a high-consequence area). Full rule: `docs/rules/tests-harness-and-fences.md`.
- Extend an existing test before you add one. Test at one layer: the lowest one that fails on main.
- No fixed sleeps, manual polling loops, per-test timeouts or test-runner retries. Wait for the event.
  Web-first auto-retrying assertions (`expect(...).toPass()`) and auto-waiting locators are allowed. A skip names its tracking issue.
- Do not add a test that reads source or workflow files as text. If a rule needs a machine check, make it a lint rule.

## Pull requests

- PRs from outside the team follow [`CONTRIBUTING.md`](CONTRIBUTING.md). Hold them to it when you review.
- One problem per PR. Aim for under 400 changed lines, tests excluded. Say why if it is bigger.
- Title: a conventional commit in plain words, for example `fix(map): pins no longer flash on zoom`.
- Body, in plain English: the problem in one or two sentences, the change, the Verification proof and tests
  kept, what you could not check. UI changes include before/after images. Motion needs a short video.
- A PR that touches auth, RLS, prices, money or migrations also carries the show-me body: pseudocode of the
  changed logic and one Mermaid diagram of the flow. Other PRs keep the short body.
  `.github/PULL_REQUEST_TEMPLATE.md` has both.
- Upload evidence to the PR. Never commit screenshots, proof sheets, plans or scratch notes. Follow
  `.agents/skills/verify-pubmax/SKILL.md` to build, drive, capture and upload the proof. A PR with no proof in its body is
  not ready to merge.
- On GitHub, mention the captain only as `@karanmrn` in PR titles, PR bodies, comments and commit messages. Write in-app handles without `@` or in inline code.
- Check each review finding against the source. Fix real ones, and every other instance of the same bug in your
  change. Dismiss false ones with a reason. Stop when the checks are green on the latest commit. After three
  rounds of fixes, stop and question the approach before a fourth.
- No `Co-Authored-By` agent trailer and no session link. Merges happen only on the captain's word.
- Fold a stack of PRs into its bottom PR and queue that once: `docs/CI_RUNBOOK.md`, "Merge a stack in one queue run".

## Asking the captain

- A question must not stop work. Finish everything that does not depend on the answer first. Then ask once, with
  all your questions together, in your final reply. Do not use a question tool that blocks your turn.
- If the option you recommend is inside your task and can be undone, take it and report it. Examples: take your
  own PR out of the merge queue to fix a bug in it, or attach proof to your own PR.
- This never covers a merge, a deploy, a production write, a migration, money, secrets, a message to a person
  outside, or a change to what we store about people. Those need the captain's word.

## Docs

- Most changes need no doc change. Agents can read the code.
- An area `AGENTS.md` holds only traps that the code cannot show, in under 4 KB. No incident stories, dates
  or PR numbers. The PR is the history. Long rules live in `docs/rules/`. Read one only for the rule you change.
- When a decision changes, rewrite or delete the old text. Do not append.
- Talk to the captain in Simplified Technical English. Use the shared `asd-ste100` skill for technical writing.
  The project `ste` checker requires an explicit request.

## Rule and Enforcement Table

| Rule | Enforcement |
| --- | --- |
| Price reads and authority follow policy | `price-read/reviewed` and `PRICE_AUTHORITY_FENCE_CONFIG` in ESLint; price accuracy also needs Review / judgment |
| Never invent venue facts, hours or prices | Review / judgment; grounded answer and price tests cover selected paths |
| Harvest URLs pass the source policy | `lib/harvest/sourcePolicy.ts`; Review / judgment for each caller |
| Referrals grant recognition only | `__tests__/referralMarkLaw.test.ts` |
| Keep performance ceilings and measure the first priced pin | `perf/AGENTS.md` and performance CI; Review / judgment for changes and approval |
| Use design primitives and CSS tokens | `gate:css-hygiene` and `voice-honesty/copy` in ESLint; Review / judgment for other styling |
| Keep UI copy honest and in the product voice | `voice-honesty/copy` in ESLint for selected literals; Review / judgment for other copy |
| Keep source files within 800 lines | ESLint `max-lines` with `lib/lineCountBaseline.mjs`; CSS uses `gate:css-hygiene` with its baseline |
| Keep migration prefixes and sequence numbers unique | `gate:unique-migrations`, with existing sequence pairs recorded in its baseline |
| Keep code free of unused exports | `npm run deadcode` (knip) in the CI `Run the source gates` step |
| Check changed code and workflow files | `npm run verify:no-mistakes:changed` and `npm run lint:workflows`; CI runs broader checks |
| Protect accounts, prices and persisted state | ESLint account, price, Pint Drop and status-writer fences; tests cover selected paths |
| Never apply migrations or deploy without the captain | Review / judgment |
| Keep scope, accessibility, design and onboarding clear | Review / judgment and the applicable tests |
| Use one focused PR and merge only on the captain's word | Review / judgment; CI checks the latest commit |

## Where things live

Each agent reads the nearest `AGENTS.md` up the tree from the file it edits.

| Area | Owner file |
| --- | --- |
| Routes, API envelope, proxy, CSP | [`app/AGENTS.md`](app/AGENTS.md) |
| Map, sheets, design primitives | [`components/AGENTS.md`](components/AGENTS.md) |
| Stores, policy leaves, vocabularies | [`lib/AGENTS.md`](lib/AGENTS.md) |
| Harvest modules (pointer to scripts) | [`lib/harvest/AGENTS.md`](lib/harvest/AGENTS.md) |
| Harvest, builders, gates, deploys | [`scripts/AGENTS.md`](scripts/AGENTS.md) |
| Migrations, RLS, permissions | [`supabase/AGENTS.md`](supabase/AGENTS.md) |
| Unit tests, PostgreSQL harness | [`__tests__/AGENTS.md`](__tests__/AGENTS.md) |
| Browser tests and browser evidence | [`e2e/AGENTS.md`](e2e/AGENTS.md) |
| iOS shell and shared native seams | [`ios/AGENTS.md`](ios/AGENTS.md) |
| Android shell | [`android/AGENTS.md`](android/AGENTS.md) |
| Datasets and price lanes | [`data/AGENTS.md`](data/AGENTS.md) |
| Published data packs (pointer to data) | [`public/data/AGENTS.md`](public/data/AGENTS.md) |
| Copy and analytics | [`docs/AGENTS.md`](docs/AGENTS.md) |
| Performance ceilings | [`perf/AGENTS.md`](perf/AGENTS.md) |

Issues: GitHub Issues on Singularityszn/pubmax, labels in `docs/agents/triage-labels.md`.
Decisions: `docs/adr/`. Vision and roadmap: `docs/factory/`. Task workflow: `docs/agents/build-methodology.md`.

## Taste

- Routes stay thin: decode input, call one store or service function, map errors to the one API envelope.
- One owner per rule. Closed vocabularies live in `lib/`.
- Design primitives own their look. Pick a variant. Do not restyle one in place.
- No new file over 800 lines. Do not grow `components/PubMap.tsx`, `components/PubMapCanvas.tsx` or
  `app/globals.css`. Extract from them.
- Default to no comment. Write one only for a constraint the code cannot show.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
