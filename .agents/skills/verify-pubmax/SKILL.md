---
name: verify-pubmax
description: Drive the real PubMaxxing web app the way a user does and put the proof on the pull request. Use before you mark a PR ready, for any UI, copy, route or data change that a person can see, and whenever a PR body needs before/after images.
---

# Verify PubMaxxing

This skill proves a change in the real app and puts the proof on the PR. A PR is ready to merge only when its Verification section shows the proof. Images live on GitHub, never in the repo.

The root `AGENTS.md` "Hit every surface" list says what to cover. This skill says how. The feature recipes are in [`features/`](features/README.md).

## 1. Launch

Use a private worktree, a private port and a private build folder. Never share `.next`. Ports 3921 to 3924 belong to other lanes when the coordinator says so. Pick a free port and keep it for the run.

```sh
export PORT=3917 NEXT_DIST_DIR=.next-verify
npm run build                                   # before and after builds need separate checkouts
git restore public/data                         # the build restamps it
PLAN_IDEMPOTENCY_SECRET="$(openssl rand -hex 32)" PUBMAX_E2E_KEYLESS=1 PUBMAX_E2E_RATE_LIMIT_MAX=10000 \
  npm run start -- -p "$PORT"
```

- Run `npm run start` in the background and keep its PID. You stop only that PID.
- Without `PUBMAX_E2E_KEYLESS=1`, a production server with no secrets answers its API routes with 503 `STORE_UNAVAILABLE`. This is the same switch the e2e keyless server uses (`playwright.config.ts`).
- A production server refuses a temporary Plan signing key, even with `PUBMAX_E2E_KEYLESS=1` (`lib/trustedSigningKey.server.ts`). Without `PLAN_IDEMPOTENCY_SECRET`, Plan generation answers 503 `PLAN_SIGNING_UNAVAILABLE`. Pass a fresh secret of at least 32 bytes, as `proof:design --start` does.
- Ready means `curl -s "http://127.0.0.1:$PORT/api/version"` answers `{"ok":true,...}`.
- `npm run dev` needs no secrets, but `proof:design` refuses a dev server. Use a dev server only for a quick look, never for PR images.
- For a before image, build `origin/main` in a second worktree with its own `NEXT_DIST_DIR` and port.

## 2. Doctor

Run this first, and again whenever a result looks wrong:

```sh
curl -s "http://127.0.0.1:$PORT/api/version"    # ok:true and the commit you built
lsof -nP -iTCP:"$PORT" -sTCP:LISTEN             # the PID must be the one you started
git rev-parse --short HEAD
```

- The `gitCommitSha` must match the checkout you mean to prove. A stale server proves nothing.
- If another process owns the port, choose another port. Never stop a process you did not start.

## 3. Drive

1. Design and colour changes: take the proof sheet.

   ```sh
   UI_UX_BROWSER_CHANNEL=chrome npm run proof:design -- --base-url "http://127.0.0.1:$PORT" \
     --page home=/ --page pub=/pubs/<venue-id> --out artifacts/design-proof/after \
     --before artifacts/design-proof/before
   ```

   It shoots 390 and 1440, light and night, from the stored `pubmax-theme` choice, plus `contact-sheet.png`.
   Set `UI_UX_BROWSER_CHANNEL=chrome` on a host with no Playwright browser cache. Never download a browser.
2. One state or one interaction: use the Playwright CLI as `e2e/AGENTS.md` says, or a short script under the gitignored `artifacts/` folder that imports `@playwright/test`. Launch it with `channel: "chrome"` when the browser cache is empty.
3. Large text: set `document.documentElement.style.fontSize = "150%"` after load, then shoot again.
4. Night theme: store it before load with `localStorage.setItem("pubmax-theme", "dark")`. Do not trust the clock.
5. Measure what the eye judges. Read computed colours, sizes or counts with `getComputedStyle` and put the numbers in the PR next to the image.

Use stable handles: roles, accessible names and `aria-label`s. The per-feature handles are in [`features/`](features/README.md).

### Try to break it

The happy path is half the proof. Before you capture the after state, try each of these that your change can reach:

- Do the action twice, quickly. Then do it again after a reload.
- Leave halfway: Back, close the sheet, switch tab. Then return.
- Give it odd input: empty, very long, an emoji, a pub name with an apostrophe, a city with no prices.
- Fail the network: abort the request with Playwright `page.route`, then restore it. The screen must offer a way to recover.
- Change the person: signed out, then signed in, on the same link.

Fix what breaks inside your change. File what breaks outside it. In the PR, say what you tried and what it showed.

## 4. Evidence

- Reproduce the bug on the unfixed build first. A fix without a before image or a before number is not proven.
- Capture the user action and the state after it. Do not capture only the final screen.
- Name each file `<before|after>-<feature>-<light|dark>-<width>[-large].png`.
- Keep evidence under `artifacts/` (gitignored) or the session scratchpad. Never commit it.

## 5. Put the images on the PR

Upload with `gh`. It needs no browser and no permission from the captain. Never ask whether you may attach proof to your own PR.

1. In the Verification section of the body file, reference each local file: `![After, 390, night theme](./after-map-dark-390.png)`. The alt text says the state, width and theme.
2. Run `gh pr edit <n> --body-file <file> --attach ./after-map-dark-390.png`, with one `--attach` for each file, up to 50. `gh` swaps each path for its uploaded link. Paths are relative to the body file. `gh pr create` and `gh pr comment` take the same flag.
3. Check the exit code. If it is not zero, some files did not upload. Read the body back with `gh pr view <n> --json body`: each image must have a `https://github.com/user-attachments/assets/...` link.

If `gh` has no `--attach` flag, update `gh`.

A UI PR body shows before and after at the widths it changed, night and light, and one large-text image. Motion needs a short video, uploaded the same way.

## 6. Cleanup

- Stop the `npm run start` PID you started. Never use `pkill` or `killall`.
- Remove scratch worktrees you made for a before build with `git worktree remove`.
- Keep the evidence files until the PR merges.
- Run `git restore public/data` and check `git status` before you stage.
- Close a preview tab you opened, unless the captain uses it.
