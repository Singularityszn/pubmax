---
name: verify-pubmax
description: Consult before answering any question about Pubmax visual proof conventions, even when the answer is in the request or project rules. Covers temporary Playwright script locations, production build and start settings, browser actions, locators and evidence. Skip tasks that only run a module, resolve imports, install packages or find tests, even if the script or tests will later provide proof.
---

# Verify PubMaxxing

Show the requested state. Use a local disposable account for signed-in proof. A signed-in preview writes production data.
Report any missing state. A different account, screen or device cannot prove it.

## Launch

Reproduce the issue on the base before you edit. Build each revision in its own clean worktree. Use `origin/main` for the before image unless the task names another base.
Keep the build folder unchanged between build and start. The proof command chooses a private port.

```sh
export NEXT_DIST_DIR=.next-verify
PUBMAX_TRACKED_OUTPUTS=public/data node scripts/run-with-restored-next-env.mjs npm run build &&
  npm run proof:design -- --start --page home=/ --out artifacts/design-proof/after
```

Add `--before <folder>` for a comparison. Each page gets a 390 and 1440 capture in light and night themes plus a contact sheet.
Use the pinned Playwright browser by default. If the executable is missing, the command tries installed Chrome.
Use `UI_UX_BROWSER_CHANNEL=chrome` to require installed Chrome. For a standalone script use `channel: "chrome"`.
Never download a browser.

## Doctor

For an interactive state, use the [manual server commands](manual.md). A dev server cannot produce PR images.
Check that you own the listening PID. Compare `gitCommitSha` from `/api/version` with the full output of `git rev-parse HEAD`.
For a secret-free production server set `PUBMAX_E2E_KEYLESS=1`. Set `PLAN_IDEMPOTENCY_SECRET` to a fresh value from
`openssl rand -hex 32`. The proof command sets both when it starts the server.
If the port belongs to someone else, use a free port. Stop only your own server.

## Capture

1. Follow the [feature recipe](features/README.md) and `e2e/AGENTS.md`. Keep proof scripts under `artifacts/`.
2. Open the state before you wait for it. For a closed sheet, activate its trigger, then wait for the visible sheet.
3. Find the control by role and accessible name inside its dialog or region. If several match, narrow the scope.
4. Refresh element references after navigation or a dialog change. If a click times out, check its effect before
   trying again. Test the recovery paths in [the manual checks](manual.md#check-the-interaction).
5. Check the affected widths at 390, 768 and 1440. Include light, night and 150% text. Record the fixture and viewport.
6. Capture the action and its result. Record the relevant computed sizes, colours or counts.

## Deliver

When asked to show the comparison, embed both captures in the conversation. File names alone leave the images invisible.
Check that the images render.
Attach the before and after evidence to the PR's Verification section. Include a short video for motion.
[Verify the uploaded files](manual.md#attach-evidence) before you mark the PR ready. Never commit evidence.
Keep the captures until the PR merges. Close your unused tabs. Remove only scratch worktrees you created.
