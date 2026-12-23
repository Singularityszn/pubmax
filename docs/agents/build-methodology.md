# Build methodology

Every task moves through the same four beats, from Michael Shimeles' Rasmic template, adapted to this
tree. A beat never overrides a law in the root [AGENTS.md](../../AGENTS.md).

## The four beats

1. **Isolate with `/new-feature`.** Start every task in a fresh worktree and branch cut from
   `origin/main`. Never build on `main`.
2. **Build with `/code-structure`.** Actions and boundaries orchestrate the why and when; a service layer
   owns the reusable how, with explicit inputs and structured returns. Here that is the policy-leaf shape
   [`lib/AGENTS.md`](../../lib/AGENTS.md) fences: one owner per rule, closed vocabularies, thin routes over
   the one API envelope [`app/AGENTS.md`](../../app/AGENTS.md) names.
3. **Prove with `/evidence-driven-testing`.** Run the repo's checks plus runtime evidence. Capture the
   BEFORE state while the issue reproduces, before the fix, when it is cheapest, and the AFTER state once
   it works. Evidence lanes: `npm run verify:no-mistakes:changed`, and `npm run e2e:cli` for shots and
   snapshots. Evidence goes on the PR, never into the repository.
4. **Ship with `/before-and-after`, then `/greploop` or `/greploop-apps`.** Validate with no-mistakes
   on the final head. That run comes before any push and before the PR. Open the PR with
   before/after proof in the body, a screenshot or video for a visible surface, measured numbers or
   output pairs otherwise. Then run `/greploop` on the opened PR, or `/greploop-apps` past Greptile's
   file-count limit. Follow the review rules in [step 7](#review-loop). Every greploop fix cycle
   commits and then pushes through the gate, so the PR head is always a gate-validated head.

## Writing for humans

Run `/unslop` over anything a person will read, before you commit, post or send it: commit messages, the
PR title and body, README and doc edits, code comments, the closing reply. It strips AI tells, swaps
fancy words for plain ones and passive voice for active. Apply it to text you wrote or changed, not to
prose you did not touch.

## Multi-agent rules

- Never commit directly to `main`.
- One worktree and one branch per task and per agent. Never reuse or modify another agent's worktree,
  branch or uncommitted work.
- **Scope check before starting.** Skim open PRs' changed files (`gh pr list`,
  `gh pr diff <n> --name-only`) and look for uncommitted work in shared checkouts. On overlap, stop and
  ask for direction.
- Never plain `--force` anywhere. Only `--force-with-lease`, and only on your own task branch.
- Resolve lockfile conflicts by regenerating, never by hand-merging.
- Worktrees do not isolate shared resources: confirm a dev-server port answers your own process, never
  run schema experiments against a shared database, and mind the shared `.next` clobber in the root
  AGENTS.md "Ways to hurt yourself".
- If a conflict cannot be resolved confidently, stop and report instead of guessing.

## Handing off to the captain's local Codex

Some steps only work on the captain's machine. Supabase's connector holds a destructive statement
(`DROP`, `REVOKE`, `DELETE`) for an approval a cloud session cannot show, so the call times out.
The [gated API deploy](../DEPLOYMENT.md#gated-api-deploy) owns production
release access and checks. See also
[deployment checks and build-policy limits](../DEPLOYMENT.md#known-github-check-sources).
When a cloud session reaches a blocker:

1. Stop at the blocker. Never reword SQL or route around an approval gate to get past it.
2. Push your work, then open an issue labelled `ready-for-agent` that a fresh agent can act on alone:
   the state you checked (commits, project and database IDs), the steps in order, the check that
   proves each step, and what is out of scope.
3. Send the captain the issue link. The captain hands it to Codex on the Mac Studio, which has the
   local credentials.
4. Do not tag `@codex` on GitHub, because that calls the cloud Codex app, not the local one. Once the
   issue is handed off, leave those steps to Codex rather than running them in parallel.

## Completing a task

1. Keep the changes limited to the assigned task.
2. Run `npm run verify:no-mistakes:changed`, the checks your change reaches. CI runs the full suite, and a
   merge needs CI green on the latest commit. Hard invariants: the root laws plus the fences in
   [`lib/AGENTS.md`](../../lib/AGENTS.md) and
   [`supabase/AGENTS.md`](../../supabase/AGENTS.md). The Playwright server is in
   [`e2e/AGENTS.md`](../../e2e/AGENTS.md) and the PostgreSQL harness is in
   [`__tests__/AGENTS.md`](../../__tests__/AGENTS.md).
3. Assemble the evidence captured along the way into before/after pairs.
4. Commit with a clear message, rebase onto the latest `origin/main`, and rerun the checks.
5. Run the no-mistakes validation on the final head. The validation owns the push. In this fleet, the
   pipeline push step is the only push. For work outside the fleet, start the gate with
   `git push no-mistakes <branch>`. Never push to `origin` directly.
6. Open the PR with `.github/PULL_REQUEST_TEMPLATE.md`: the problem, the change, the Verification proof
   with its before/after pairs, the tests kept and what you could not check. A PR that touches auth, RLS, prices,
   money or migrations also carries the show-me body: pseudocode and one Mermaid diagram. Other PRs keep the
   short body.
7. <a id="review-loop"></a>Run `/greploop` or `/greploop-apps`. Present the PR URL when Greptile reports
   5/5 with zero unresolved comments. If either condition remains unmet after three fix cycles, stop.
   Question the approach and tell the captain what remains unresolved. Each fix cycle commits and then pushes with
   `git push no-mistakes <branch>` or a fresh `no-mistakes axi run`, never a plain `git push`. That
   command replaces the default push step of the greploop skill.

A merge happens only on the captain's word. Keep the worktree until the PR is merged or closed.

## Skill sources

An agent without these skills follows the beats above by hand.

| Skill | Install |
| --- | --- |
| `new-feature`, `code-structure`, `evidence-driven-testing`, `before-and-after`, `greploop-apps`, `unslop` | `npx skills add michaelshimeles/skills -s "*"` |
| `greploop` | `npx skills add greptileai/skills@greploop` |
