// WHEN A PULL REQUEST RUNS THE BROWSER LAW PINS (docs/CI_RUNBOOK.md, "The
// required checks and the merge queue"; owner decision, 5 Dec 2026).
//
// The law pins are part of CI check. A pull request skips them only when every
// changed file is docs, data, supabase, unit tests, scripts other than the
// browser harness, or server-only lib code. Every other path, an empty diff and
// a diff that cannot be read run them, so the gate fails open. The step is
// EXECUTED here with a stand-in `git` that prints the diff.

import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { defined } from "@/__tests__/helpers/defined";

type Workflow = { jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }> };

const workflow = parse(readFileSync(join(process.cwd(), ".github/workflows/ci.yml"), "utf8")) as Workflow;
const RUN = defined(
  defined(workflow.jobs["law-pins"]).steps.find((step) => step.name === "Classify the browser area")?.run,
);

const scratch = mkdtempSync(join(tmpdir(), "pubmax-browser-area-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
writeFileSync(
  join(scratch, "git"),
  '#!/bin/sh\n[ "$*" = "diff --no-renames --name-only HEAD^1 HEAD" ] || { echo "unexpected git $*" >&2; exit 2; }\nprintf "%s" "$FAKE_DIFF"\nexit "${FAKE_GIT_STATUS:-0}"\n',
);
chmodSync(join(scratch, "git"), 0o755);

function area(files: string[], env: Record<string, string> = {}): string {
  const output = join(mkdtempSync(join(scratch, "out-")), "github-output");
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-e", "-c", RUN], {
    encoding: "utf8",
    env: {
      ...process.env, PATH: `${scratch}:${process.env.PATH ?? ""}`, GITHUB_OUTPUT: output,
      EVENT_NAME: "pull_request", FAKE_DIFF: files.map((file) => `${file}\n`).join(""), ...env,
    },
  });
  expect(result.status, result.stderr).toBe(0);
  return defined(/^run=(\w+)$/m.exec(readFileSync(output, "utf8"))?.[1]);
}

describe("the browser area of a pull request", () => {
  it.each([
    { files: ["docs/CI_RUNBOOK.md", "e2e/AGENTS.md"], run: "false" },
    { files: ["data/freshness_registry.json", "public/data/london/venues.slim.json"], run: "false" },
    { files: ["supabase/migrations/0001_a.sql", "__tests__/osvGate.test.ts"], run: "false" },
    { files: ["scripts/ci/osv-gate.mjs", "lib/pintStore.server.ts"], run: "false" },
    { files: ["components/PubMap.tsx", "docs/CI_RUNBOOK.md"], run: "true" },
    { files: ["e2e/smoke.spec.ts"], run: "true" },
    { files: ["scripts/e2e/build-playwright-servers.ts"], run: "true" },
    { files: ["proxy.ts"], run: "true" },
    { files: ["package-lock.json"], run: "true" },
    { files: ["lib/venues.ts"], run: "true" },
    { files: [".github/workflows/ci.yml"], run: "true" },
    { files: [], run: "true" },
  ])("reads $files as run=$run", ({ files, run }) => {
    expect(area(files)).toBe(run);
  });

  it("runs the pins when the diff cannot be read", () => {
    expect(area(["docs/CI_RUNBOOK.md"], { FAKE_GIT_STATUS: "1" })).toBe("true");
  });

  it.each(["merge_group", "push", "workflow_dispatch"])("runs the pins on %s without reading a diff", (event) => {
    expect(area(["docs/CI_RUNBOOK.md"], { EVENT_NAME: event, FAKE_GIT_STATUS: "2" })).toBe("true");
  });
});
