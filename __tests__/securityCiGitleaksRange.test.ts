// WHICH COMMITS GITLEAKS READS, BY EVENT (docs/CI_RUNBOOK.md, "Security CI is
// blocking").
//
// A pull request, a merge group and a push read only their new commits
// (base..head). Reading all of history took about four minutes of every run.
// A push to main once scanned every ref, so a finding on an unmerged branch
// turned main red on every push. The weekly and manual runs still read every
// ref. The step is EXECUTED here, in a shallow clone of a real repository as
// actions/checkout leaves it, with a stand-in `gitleaks` that prints the range
// it was given and how many commits that range holds.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { defined } from "@/__tests__/helpers/defined";

type Step = { name?: string; run?: string; env?: Record<string, string> };
type Workflow = { jobs: Record<string, { steps: Step[] }> };

const workflow = parse(
  readFileSync(join(process.cwd(), ".github/workflows/ci.yml"), "utf8"),
) as Workflow;
const gitleaksStep = defined(
  defined(workflow.jobs.security, "Security CI check job").steps.find((step) => step.name === "gitleaks"),
  "gitleaks step",
);
const RUN = defined(gitleaksStep.run, "gitleaks run");

const scratch = mkdtempSync(join(tmpdir(), "pubmax-gitleaks-range-"));
const upstream = join(scratch, "upstream");
const bin = join(scratch, "bin");
const commits = { base: "", pushed: "", sibling: "", longHead: "" };

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(message: string): string {
  writeFileSync(join(upstream, "file.txt"), `${message}\n`);
  git(upstream, "add", "file.txt");
  git(upstream, "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
  return git(upstream, "rev-parse", "HEAD");
}

beforeAll(() => {
  mkdirSync(upstream, { recursive: true });
  mkdirSync(bin, { recursive: true });
  git(upstream, "init", "-q", "-b", "main");
  git(upstream, "config", "uploadpack.allowReachableSHA1InWant", "true");
  for (let index = 0; index < 5; index += 1) commits.base = commit(`history ${index}`);
  commits.pushed = commit("pushed");
  // A commit that is not an ancestor of the pushed head, as a force push leaves.
  git(upstream, "checkout", "-q", "-b", "other", commits.base);
  commits.sibling = commit("sibling");
  // A branch longer than the fetch depth, so the shallow edge falls inside its range.
  git(upstream, "checkout", "-q", "-b", "long", commits.base);
  for (let index = 0; index < 105; index += 1) commits.longHead = commit(`long ${index}`);
  git(upstream, "checkout", "-q", "main");
  writeFileSync(
    join(bin, "gitleaks"),
    '#!/bin/sh\nfor arg in "$@"; do printf "%s\\n" "$arg"; done\n' +
      'range="$(printf "%s\\n" "$@" | sed -n "s/^--log-opts=--full-history //p")"\n' +
      'printf "count=%s\\n" "$(git rev-list --count $range)"\n',
  );
  chmodSync(join(bin, "gitleaks"), 0o755);
  // A stand-in `timeout` that logs each fetch and fails the first
  // $FAIL_TRIES fetches of $FAIL_SHA as a network fault would, and a `sleep`
  // that does not wait.
  writeFileSync(
    join(bin, "timeout"),
    '#!/bin/sh\nshift\nlast=""; for arg in "$@"; do last="$arg"; done\necho "$last" >> "$FETCH_LOG"\n' +
      'tries="$(grep -cxF "$last" "$FETCH_LOG")"\n' +
      'if [ "$last" = "$FAIL_SHA" ] && [ "$tries" -le "${FAIL_TRIES:-0}" ]; then\n' +
      '  echo "fatal: unable to access: Connection timed out" >&2; exit 124\nfi\nexec "$@"\n',
  );
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "timeout"), 0o755);
  chmodSync(join(bin, "sleep"), 0o755);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A depth-1 clone of `checkout`, as actions/checkout leaves the workspace. */
function shallowClone(checkout: string): string {
  const clone = mkdtempSync(join(scratch, "clone-"));
  git(clone, "init", "-q");
  git(clone, "remote", "add", "origin", `file://${upstream}`);
  git(clone, "fetch", "-q", "--no-tags", "--depth=1", "origin", checkout);
  git(clone, "checkout", "-q", "FETCH_HEAD");
  return clone;
}

type ScanEnv = { EVENT_NAME: string; BASE_SHA?: string; HEAD_SHA: string; FAIL_SHA?: string; FAIL_TRIES?: string };

function runStep(env: ScanEnv) {
  const clone = shallowClone(env.HEAD_SHA);
  const fetchLog = join(clone, ".fetch-log");
  const result = spawnSync("bash", ["-c", RUN], {
    cwd: clone,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      GH_TOKEN: "test-token",
      BASE_SHA: "",
      FETCH_LOG: fetchLog,
      ...env,
    },
  });
  const fetches = existsSync(fetchLog) ? readFileSync(fetchLog, "utf8").trim().split("\n") : [];
  return { ...result, fetches };
}

function scan(env: ScanEnv) {
  const result = runStep(env);
  expect(result.status, result.stderr).toBe(0);
  const args = result.stdout.split("\n");
  expect(args).toContain("--redact");
  expect(args[args.indexOf("--config") + 1]).toBe(".gitleaks.toml");
  const opts = defined(args.find((line) => line.startsWith("--log-opts=")), `log opts in ${result.stdout}`);
  const count = Number(defined(args.find((line) => line.startsWith("count="))).slice("count=".length));
  return { opts: opts.slice("--log-opts=".length), count };
}

describe("the gitleaks step", () => {
  it.each(["pull_request", "merge_group", "push"])("scans only the commits a %s added", (event) => {
    expect(scan({ EVENT_NAME: event, BASE_SHA: commits.base, HEAD_SHA: commits.pushed })).toEqual({
      opts: `--full-history ${commits.base}..${commits.pushed}`,
      count: 1,
    });
  });

  it("reads the whole range when it is longer than the fetch depth", () => {
    expect(scan({ EVENT_NAME: "pull_request", BASE_SHA: commits.base, HEAD_SHA: commits.longHead })).toEqual({
      opts: `--full-history ${commits.base}..${commits.longHead}`,
      count: 105,
    });
  });

  it.each([
    ["the branch is new", "0000000000000000000000000000000000000000"],
    ["the base is missing", ""],
  ])("scans the head's complete history when %s", (_, before) => {
    expect(scan({ EVENT_NAME: "push", BASE_SHA: before, HEAD_SHA: commits.pushed })).toEqual({
      opts: `--full-history ${commits.pushed}`,
      count: 6,
    });
  });

  it("tries a failed base fetch again and still scans only base..head", () => {
    const env = { EVENT_NAME: "pull_request", BASE_SHA: commits.base, HEAD_SHA: commits.pushed };
    expect(scan({ ...env, FAIL_SHA: commits.base, FAIL_TRIES: "2" })).toEqual({
      opts: `--full-history ${commits.base}..${commits.pushed}`,
      count: 1,
    });
  });

  // The table is read before beforeAll makes the commits, so each row is a function.
  it.each([
    ["the base fetch fails three times", () => ({ BASE_SHA: commits.base, FAIL_SHA: commits.base, FAIL_TRIES: "3" })],
    ["the previous head is not on the server", () => ({ BASE_SHA: "1234567890abcdef1234567890abcdef12345678" })],
  ])("fails with an error and scans nothing when %s", (_, baseEnv) => {
    const base = baseEnv();
    const result = runStep({ EVENT_NAME: "push", HEAD_SHA: commits.pushed, ...base });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`::error::gitleaks could not fetch ${base.BASE_SHA} from GitHub after 3 tries`);
    expect(result.stdout).not.toContain("--log-opts=");
    expect(result.fetches).toEqual([commits.pushed, base.BASE_SHA, base.BASE_SHA, base.BASE_SHA]);
  });

  it("scans only the pushed range after a force push", () => {
    expect(scan({ EVENT_NAME: "push", BASE_SHA: commits.sibling, HEAD_SHA: commits.pushed })).toEqual({
      opts: `--full-history ${commits.sibling}..${commits.pushed}`,
      count: 1,
    });
  });

  it.each(["schedule", "workflow_dispatch"])("scans every ref on a %s run, after a failed fetch", (event) => {
    const { opts, count } = scan({ EVENT_NAME: event, HEAD_SHA: commits.pushed, FAIL_SHA: "+refs/tags/*:refs/tags/*", FAIL_TRIES: "2" });
    expect(opts).toBe("--full-history --all");
    // main, other and long: every commit in the repository.
    expect(count).toBe(5 + 1 + 1 + 105);
  });
});
