<!-- New here? Read CONTRIBUTING.md first. We close PRs that nobody ran, and features that have no agreed issue. -->

## Problem

<!-- One or two sentences, in plain English. -->

## Change

<!-- What you changed, and why this way. -->

## Verification

<!-- The proof that the change works: a repro command, a temporary test, a scenario run, a trace, or before/after captures, with the results. For UI: before/after images at the widths you checked. For motion: a short video. Upload them here, never commit them (`.agents/skills/verify-pubmax/SKILL.md`, step 5). "Tests pass" alone is not proof. On GitHub, mention the captain only as `@karanmrn`. Keep in-app handles untagged or in inline code. -->

Tests kept: none

<!-- A temporary proof test is deleted before commit. List a new permanent test only when it clears the keep bar in AGENTS.md (Tests): it catches a realistic regression that existing checks miss AND (users would hit it and we would drop work to hotfix it, or it guards a high-consequence area). For each kept test, name that regression. -->

## What I could not check

<!-- Say "nothing" if nothing. -->

<!--
SHOW-ME BODY: only when this PR touches auth, RLS, prices, money or migrations.
Delete this block otherwise. When it applies, add both sections:

## Pseudocode
The changed logic, in a few lines.

## Flow
One Mermaid diagram of the request or data flow that changed.
-->

## Security checklist

- [ ] No new self-asserted-handle write path without `gateHandleAction` / JWT
- [ ] New `/api/*` routes use `assertServerEnv()` + `jsonNoStore` (no CORS allow-origin)
- [ ] Secrets stay out of client bundles / logs (`ADMIN_TOKEN`, service role, salts)
- [ ] Visibility / privacy: hidden or friends/legacy content cannot leak via feed, comments, reactions, notifications, or storage URLs
- [ ] Uploads (if any) go through magic-byte + EXIF strip seams
- [ ] Tests cover ownership denial and/or visibility gates for changed routes
