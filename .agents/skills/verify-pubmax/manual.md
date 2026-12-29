# Capture one state

## Start a private server

Use the build folder from [Launch](SKILL.md#launch). Choose an unused private port.
Respect any ports the coordinator reserved. Run the server in a separate terminal and keep its PID.

```sh
export PORT=3917 NEXT_DIST_DIR=.next-verify
PLAN_IDEMPOTENCY_SECRET="$(openssl rand -hex 32)" PUBMAX_E2E_KEYLESS=1 PUBMAX_E2E_RATE_LIMIT_MAX=10000 \
  npm run start -- --hostname 127.0.0.1 -p "$PORT"
```

Without the keyless switch, a production build without secrets returns `STORE_UNAVAILABLE`.
The Plan signer also needs a fresh key of at least 32 bytes. Otherwise it returns `PLAN_SIGNING_UNAVAILABLE`.

Check the port and revision before capture and after any unexpected result.

```sh
lsof -nP -iTCP:"$PORT" -sTCP:LISTEN
curl -fsS "http://127.0.0.1:$PORT/api/version"
git rev-parse HEAD
```

The server must return `ok: true` and the exact commit in `gitCommitSha`.
To use this server for the sheet, replace `--start` with `--base-url "http://127.0.0.1:$PORT"`.
To require installed Chrome, set `UI_UX_BROWSER_CHANNEL=chrome`.

## Check the interaction

Use the Playwright CLI or import `@playwright/test` in a script under `artifacts/`.

- Set `localStorage.setItem("pubmax-theme", "dark")` before navigation for night captures.
- Set `document.documentElement.style.fontSize = "150%"` after load for large text.
- Repeat the action twice in quick succession. Reload and repeat it.
- Leave halfway through the task. Close the sheet or change tabs. Return and check the state.
- Try an empty value, long text, an apostrophe, an emoji or a city without prices where applicable.
- Abort a request with `page.route`. Restore the network and check recovery.
- Try the same local link with a guest and a signed-in fixture.

Fix failures in your change. Report any other failure with its evidence.

## Attach evidence

Show both themes at each affected width. Include a large-text capture and a short video for motion.

1. Name the file `<before|after>-<feature>-<light|dark>-<width>[-large].png`.
2. Use the host's PR attachment tool. Include the state, theme and width in the alt text.
3. If the host uses GitHub CLI with attachment support, put `![After, 390, night theme](./after-map-dark-390.png)` in the body file.
   Resolve each attachment path relative to the directory that contains the body file.
   Run `gh pr edit <n> --body-file <file> --attach ./after-map-dark-390.png`. Use one `--attach` per file.
4. Read the published body back. Open each uploaded link. Report any missing upload.

The build wrapper restores tracked data and Next configuration. Inspect `git status` for new files before staging.
