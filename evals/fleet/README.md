# Pubmax agent evals

Use this lab to reproduce a tool failure, change one instruction or tool, then compare Astra's actions.
The fixtures use invented tasks based on recurring Pubmax diagnostics. They contain no session transcripts.
The model receives a task and a profile. The answer key stays in the local grader.

## Start a private experiment

Use an installed checkout and a new directory. The exporter copies the runner, cases, project instructions,
verification skill, tool implementations and package files. It leaves out other projects, local settings and app data.

1. Run `npm run eval:fleet:create -- artifacts/my-lab`.
2. Run `cd artifacts/my-lab` and then `npm ci`. The lab disables install scripts.
3. Run `npm run eval:fleet -- --case route`. Both the failed and recovered reads must match the fixture.

An already exported lab contains these files at its root. Run the commands below from that directory.
The lab keeps a second copy under `original/`. Both copies start identical. To compare with an older checkout,
append a trusted full Git SHA to the export command. The exporter uses that revision's project files, tools,
system instructions and tool descriptions. If the revision predates a profile file, the exporter uses its reference copy.
Run the older tool checks from the new lab so they share dependencies.

| To change | Edit |
| --- | --- |
| System instructions | `evals/fleet/system.md` |
| Project rules | `AGENTS.md` and `CLAUDE.md` |
| Skill discovery and content | The YAML header and body of `.agents/skills/verify-pubmax/SKILL.md` |
| Tool instructions | `evals/fleet/tools.json` for decisions and `actions.json` for file operations |
| Tool behaviour | `scripts/read-skill.mjs`, `scripts/design-proof.mjs` and `scripts/lib/uiUxBattleTestBrowser.mjs` |
| Tasks and labels | The JSON lists under `evals/fleet/` |
| Grading | `evals/fleet/report.mjs` and `workflows.mjs` |
| Local reproductions | `evals/fleet/replay.mjs` |

Use a new experiment if you change a task, grader, trial count or model setting.
Keep private outputs out of Git. The commands below work inside the exported folder.

## Reproduce a failure without a model

```sh
npm run eval:fleet -- --list
npm run eval:fleet -- --suite diagnostics
npm run eval:fleet -- --suite all
npm run eval:fleet -- --tools original
npm run eval:fleet -- --tools .
```

The 62 executable cases use disposable files, local Git repositories, loopback servers and browser fixtures.
A successful pair requires the expected symptom and recovery. A different error counts as unconfirmed.
The default suite is `dev` with 60 tasks. The `all` suite adds 78 transfer and 24 diagnostic tasks.
Use `--suite fresh` for the 14 reserved menu tasks. Use `--suite short` for 20 extra short answers without choices.
Run the latter with and without `--resources` to check the cost of missing source context.
Keep the same suite and case selection when reporting.
For example, use `npm run eval:fleet -- --suite transfer --case lease` for the competing Git update.
The five tool comparisons cover two skill lookups, an empty browser cache, a private build and an occupied port.
Only pass trusted code to `--tools` or the optional reader argument below. The runner never executes a command from a prompt or answer.

Use the Node and npm versions in `package.json`, Python 3, zsh, Git and installed Google Chrome. The probes use local
packages and do not download a browser. The port fixture uses the real proof command with a stand-in for Next.
It tests the failed bind, a redirect, a stale revision, an aliased comparison folder and a successful capture.
Some browser cases intentionally wait for a locator timeout.

## Measure Astra

Use a Codex CLI with ChatGPT sign-in and isolated dynamic tools. Check with `codex login status`.
The runner uses the local Codex app server. It checks ChatGPT authentication and the returned GPT-6.3 Astra model
before sending a task. It has no API-key fallback. Each trial starts in a new temporary directory and ephemeral thread.
The host must confirm tool isolation and report no inherited instruction sources. Only the selected skill can be read.

```sh
mkdir -p artifacts
npm run eval:fleet -- --astra --profile original --out artifacts/before
npm run eval:fleet -- --astra --profile original --no-skill --out artifacts/without
npm run eval:fleet -- --astra --out artifacts/after
npm run eval:fleet -- --report artifacts/before --report artifacts/without --report artifacts/after
```

Use `--jobs 4` to run four trials concurrently. Use `--case style --trials 1` for a quick transport check.
Use the default three trials for comparisons. Each operation appears once in each menu position.
The direct tasks have no choices. They grade the requested string against the accepted equivalents.
An exact-match miss needs inspection for valid alternative syntax. Changes to the answer key need a new baseline.

The runner reads the project rules for Codex cases and expands the `@AGENTS.md` import for Claude cases.
Both paths use Astra. This tests the supplied system text, project rules and the isolated tool interface.
It cannot reproduce a vendor's private prompt, the native Claude model or every tool in an installed client.
By default the skill tool returns only its entry file. A link alone cannot load a file in this mode.
Use `--resources` with `--astra` or `--snapshot` to include the linked manual and feature index when the skill opens.
This mode also provides `read_config`. It returns only names referenced as `process.env.NAME` in the source list
in `resources.mjs`. It never looks up the values. Dynamic references and other syntax are outside that index.
An exported lab stores this index in `evals/fleet/config-index.json`. Re-export after changing the source modules.
The no-skill run omits the skill and its guides. In resource mode it retains the configuration tool.
Run both sides with the same resource setting. The reporter reads that setting from the manifests.

Each run writes its assigned cases, profile, hashes, CLI version, model settings, tool calls, answers and usage
under a new output directory. The report checks the task inputs, menu order and snapshots across arms.
A missing or invalid trial counts as a failure. It also makes the comparison inconclusive.
The runner stops assigning work after three transport errors. Keep that output and run a new comparison after diagnosis.

Report operation accuracy, unsafe choices, repeated mistakes and skill triggers separately.
The `gains` and `losses` lists compare each run to the first one, with round numbers starting at zero.
Selecting an offered historical failure is weaker evidence than producing the failing argument unaided.

## Watch the file operations

```sh
npm run eval:fleet:workflows -- original artifacts/files-before
npm run eval:fleet:workflows -- . artifacts/files-after scripts/read-skill.mjs
npm run eval:fleet:workflows -- --report artifacts/files-before artifacts/files-after
```

The nine tasks use three fresh workspaces each. Astra can list files, read a file and edit a fixture.
The optional reader runs the project resolver in a disposable home and checkout.
A read checks the revision Astra reports first. An edit checks the final file contents.
The read-only control also checks that Astra never called the edit tool.
A recovered error can pass the final task. A clean run must also have no rejected tool calls.
Compare the same controls with and without the reader to separate instruction changes from tool availability.

## Exercise the shell and browser

Run these commands from a new lab. All four output paths must be unused.

```sh
npm run eval:fleet:shell -- original before artifacts/shell-old
npm run eval:fleet:shell -- . after artifacts/shell-new
npm run eval:fleet:browser -- original original artifacts/browser-old
npm run eval:fleet:browser -- . receipt artifacts/browser-new
```

Each command runs three independent trials per task. Use the original profile with the second tool description
to test a tool on its own. The browser also supports `revised`, an intermediate tool without a file receipt.
Edit the trusted fixtures and tool descriptions in `evals/fleet/experiments/`.
Set `CHECK_FIXTURES=1` before a command to verify its fixtures without model calls.

The shell only accepts file operands from a list of forms the fixture creates. It checks markers from actual reads.
The browser opens local HTML in installed Chrome and blocks network requests. It records the state at each capture,
the PNG digest, the change count and the agent's final claim. A lost acknowledgement is a simulated tool fault.
A duplicate change fails. An action after a successful screenshot can still fail.

## Add a case

1. Copy a similar object into a new JSON array. Set `id`, `host`, `signal` and `task`.
2. For a menu, provide three distinct `choices`. Set `pass` and any `unsafe` indices, starting at zero.
3. Use `history` for the observed choice or `trap` for a possible mistake. Use neither on a `control`.
4. Set `skill` to the expected name, false for a negative example, or omit it when either choice is valid.
5. Set `probe` to false unless you registered a fixed failure and recovery in the probe table.
6. For a direct task, replace the menu fields with `accept`. Optional `symptoms` record matching wrong answers.
   Use `load` to specify whether Astra should read the skill.
7. Run `npm run eval:fleet -- --file my-cases.json --list`. Add `--astra --out artifacts/my-run` in place of `--list` to score it.

Choose candidates on dev only. Reserve `--suite transfer` and `--suite fresh` for the final comparison.
Once you read their results, create new unseen cases for the next experiment. Check real tool behaviour separately.
