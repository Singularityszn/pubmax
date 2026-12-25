# Contributing

Thank you for wanting to make PubMaxxing better. We are a very small team. A small, proven bug fix is the contribution we can merge fastest.

## What we take

- **Bug fixes.** Fix one bug that a drinker can hit. Link its issue, or describe how to see the bug.
- **Small docs fixes.** A wrong command, a dead link or a stale fact.
- **Issues.** A clear bug report is a full contribution. So is a wrong price, with the pub and what you paid.

Open an issue and wait for a yes before you write any of these:

- a new feature, page or API route, or a redesign
- a refactor, or a dependency change
- a change to sign-in, permissions, money, database migrations or GitHub workflows
- a new price source, or a change to published prices

We close a PR that skips this step, even when the code is good.

## Rules for every PR

1. **One problem per PR.** Aim for under 400 changed lines, tests excluded.
2. **Run it.** Use the app as a drinker would and check that your change works. We do not merge code that its author never ran.
3. **Show the proof.** Put what you did and what you saw in the Verification section. "Tests pass" alone is not proof. A UI change needs before and after pictures on a phone width and a desktop width.
4. **Never invent a fact.** Do not make up a price, opening hours or pub history.
5. **Say what you could not check.** We prefer an honest gap to a confident guess.
6. **Keep three or fewer PRs open at once.**

AI tools are welcome. You are the author. Read every line, run the change and answer the review yourself. We close bulk or automated PRs that nobody ran.

## Set up

Use a Node.js version that `engines.node` in [`package.json`](package.json) accepts.

```sh
npm install
npm run dev   # http://localhost:3000, no secrets needed
```

Before you push, run the checks that your change reaches:

```sh
npm run verify:no-mistakes:changed
```

[`AGENTS.md`](AGENTS.md) holds the code rules, for people and for coding agents. An `AGENTS.md` in a folder adds the rules for that folder. [`verify-pubmax`](.agents/skills/verify-pubmax/SKILL.md) shows how to build the app and take the pictures.

## Open the PR

1. Fork the repository and make a branch.
2. Give the PR a plain title in this form: `fix(map): pins no longer flash on zoom`.
3. Fill in the [template](.github/PULL_REQUEST_TEMPLATE.md).
4. Leave the PR as a draft until it is ready.

A maintainer starts the checks on a PR from a fork, so they do not run at once. We merge when the checks are green and a maintainer agrees. We can decline a working PR that does not fit the product. We can close a PR when its author has not answered a review for 14 days.

## Security

Do not open a public issue for a security problem. [Report it privately](https://github.com/Singularityszn/pubmax/security/advisories/new).
