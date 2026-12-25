import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  ReleaseRefusal,
  releaseProduction,
  type ReleaseDeps,
} from "@/scripts/lib/releaseProduction.mjs";

const ROOT = path.resolve(__dirname, "..");
const SHA = "a".repeat(40);

type SmokeStep = { id?: string; env?: Record<string, string>; run?: string };

/** The workflow's "bound" step, as GitHub reads it. */
function boundStep(): SmokeStep {
  const workflow = parse(readFileSync(path.join(ROOT, ".github/workflows/prod-smoke.yml"), "utf8"));
  const step = (workflow.jobs.smoke.steps as SmokeStep[]).find((candidate) => candidate.id === "bound");
  if (!step?.run) throw new Error("prod-smoke.yml has no bound step");
  return step;
}

function runBoundStep(input: {
  eventName: "workflow_dispatch" | "deployment_status";
  live: string;
  expected?: string;
  expectedSha?: string;
  gitCommitSha?: string;
}) {
  const bin = mkdtempSync(path.join(tmpdir(), "prod-smoke-bound-"));
  writeFileSync(
    path.join(bin, "curl"),
    [
      "#!/bin/sh",
      'for arg in "$@"; do url="$arg"; done',
      '[ "$url" = "https://pubmaxxing.com/api/version" ] || exit 22',
      'printf \'{"deploymentId":"%s","gitCommitSha":"%s"}\' "$FAKE_LIVE" "$FAKE_GIT_COMMIT_SHA"',
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(bin, "jq"),
    [
      `#!${process.execPath}`,
      'const fields = { ".deploymentId // empty": "deploymentId", ".gitCommitSha // empty": "gitCommitSha" };',
      'const field = fields[process.argv[3]];',
      'if (process.argv[2] !== "-r" || !field) process.exit(2);',
      'let body = "";',
      'process.stdin.on("data", (chunk) => { body += chunk; });',
      'process.stdin.on("end", () => { process.stdout.write(`${JSON.parse(body)[field] ?? ""}\\n`); });',
      "",
    ].join("\n"),
  );
  chmodSync(path.join(bin, "curl"), 0o755);
  chmodSync(path.join(bin, "jq"), 0o755);
  const outputFile = path.join(bin, "github-output");
  writeFileSync(outputFile, "");
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", boundStep().run as string], {
    encoding: "utf8",
    env: {
      NODE_ENV: "test",
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_OUTPUT: outputFile,
      FAKE_LIVE: input.live,
      FAKE_GIT_COMMIT_SHA: input.gitCommitSha ?? "",
      EVENT_NAME: input.eventName,
      EXPECTED_SHA: input.expectedSha ?? "",
      EXPECTED_DEPLOYMENT_ID: input.expected ?? "",
    },
  });
  const output = readFileSync(outputFile, "utf8");
  rmSync(bin, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, output };
}

type Call = { command: string; args: string[] };

function harness(overrides: Partial<Record<string, { status: number; stdout: string }>> = {}) {
  const calls: Call[] = [];
  const said: string[] = [];
  let clock = 1_000_000;
  const liveIds = ["dpl_old", "dpl_new"];
  const run: ReleaseDeps["run"] = async (command, args) => {
    calls.push({ command, args });
    const key = `${command} ${args.slice(0, 2).join(" ")}`;
    const override = Object.entries(overrides).find(([prefix]) => key.startsWith(prefix));
    if (override?.[1]) return override[1];
    if (command === "git" && args[0] === "status") return { status: 0, stdout: "" };
    if (command === "git" && args[0] === "fetch") return { status: 0, stdout: "" };
    if (command === "git" && args[0] === "rev-parse") return { status: 0, stdout: `${SHA}\n` };
    if (command === "node") return { status: 0, stdout: "Production: https://pubmax-abc.vercel.app\n" };
    if (command === "gh" && args[0] === "run" && args[1] === "list") {
      return {
        status: 0,
        stdout: JSON.stringify([{
          databaseId: 77, headSha: SHA, createdAt: new Date(clock).toISOString(), displayTitle: "Production smoke dpl_new",
        }]),
      };
    }
    return { status: 0, stdout: "" };
  };
  const deps: ReleaseDeps = {
    run,
    deploymentIdAt: async (origin) =>
      origin === "https://pubmax-abc.vercel.app" ? "dpl_new" : (liveIds.shift() ?? "dpl_new"),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    say: (line) => said.push(line),
  };
  return { deps, calls, said };
}

function environmentHarness({ deploymentId = "dpl_new", promoteStatus = 0 }: {
  deploymentId?: string | null;
  promoteStatus?: number;
} = {}) {
  const fixture = harness({ "vercel promote": { status: promoteStatus, stdout: "" } });
  const { deps } = fixture;
  const events: string[] = [];
  const environments = {
    preview: {
      NEXT_PUBLIC_SUPABASE_URL: "https://preview-fixture.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-preview-key",
    },
    production: {
      CRON_SECRET: "fixture-production-secret",
      NEXT_PUBLIC_SUPABASE_URL: "https://production-fixture.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-production-key",
    },
  };
  let artifact: { buildEnv: Record<string, string>; runtimeEnv: Record<string, string> } | null = null;
  let domainDeploymentId = "dpl_old";
  let liveReads = 0;
  const run = deps.run;
  deps.preflight = [{ name: "migration ledger", run: async () => { events.push("preflight"); } }];
  deps.run = async (command, args, options) => {
    const result = await run(command, args, options);
    if (command === "node" && args[0] === "scripts/deploy-vercel.mjs") {
      // Model the documented deploy consumer, not the release helper's source.
      // https://vercel.com/docs/cli/deploy#prod
      // https://vercel.com/docs/cli/deploy#skip-domain
      events.push("deploy");
      const targetIndex = args.indexOf("--target");
      const target = args.includes("--prod") ? "production"
        : args.find((arg) => arg.startsWith("--target="))?.slice("--target=".length)
          ?? (targetIndex >= 0 ? args[targetIndex + 1] : "preview");
      const env = target === "production" ? environments.production : environments.preview;
      artifact = { buildEnv: { ...env }, runtimeEnv: { ...env } };
      if (target === "production" && !args.includes("--skip-domain")) domainDeploymentId = "dpl_new";
    }
    if (command === "vercel" && args[0] === "promote") {
      events.push("promote");
      expect(args[1]).toBe("https://pubmax-abc.vercel.app");
      // Promotion assigns domains to the existing artifact. It does not select new values.
      if (result.status === 0) domainDeploymentId = "dpl_new";
    }
    if (command === "gh" && args[0] === "workflow") events.push("dispatch");
    if (command === "gh" && args[0] === "run" && args[1] === "watch") events.push("watch");
    return result;
  };
  deps.deploymentIdAt = async (origin) => {
    if (origin === "https://pubmax-abc.vercel.app") {
      events.push("identity");
      expect(domainDeploymentId).toBe("dpl_old");
      return deploymentId;
    }
    expect(origin).toBe("https://pubmaxxing.com");
    events.push("live");
    return liveReads++ === 0 ? "dpl_old" : domainDeploymentId;
  };
  return { ...fixture, events, artifact: () => artifact, domainDeploymentId: () => domainDeploymentId };
}

describe("releaseProduction", () => {
  it("keeps the uploaded deployment bound when a project alias moves before promotion", async () => {
    const immutableUrl = "https://pubmax-abc.vercel.app";
    const projectAlias = "https://pubmax-project.vercel.app";
    const fixture = harness({
      "node scripts/deploy-vercel.mjs": {
        status: 0,
        stdout: `▲ Production      ${immutableUrl}\n▲ Aliased         ${projectAlias}\n`,
      },
    });
    const events: string[] = [];
    const canonicalIds = ["dpl_old", "dpl_new"];
    let aliasDeploymentId = "dpl_old";
    const { deps } = fixture;
    const run = deps.run;
    const sleep = deps.sleep;
    deps.preflight = [{ name: "migration ledger", run: async () => { events.push("preflight"); } }];
    deps.run = async (command, args, options) => {
      const result = await run(command, args, options);
      if (command === "node" && args[0] === "scripts/deploy-vercel.mjs") events.push("deploy");
      if (command === "vercel" && args[0] === "promote") {
        // The provider can move the alias after its earlier identity lookup.
        aliasDeploymentId = "dpl_new";
        const promotedId = args[1] === immutableUrl ? "dpl_new" : aliasDeploymentId;
        events.push(`promote:${args[1]}:${promotedId}`);
      }
      if (command === "gh" && args[0] === "workflow") events.push("dispatch");
      if (command === "gh" && args[0] === "run" && args[1] === "watch") events.push("watch");
      return result;
    };
    deps.deploymentIdAt = async (origin) => {
      if (origin === immutableUrl) {
        events.push("verify:immutable:dpl_new");
        return "dpl_new";
      }
      if (origin === projectAlias) {
        events.push(`verify:alias:${aliasDeploymentId}`);
        return aliasDeploymentId;
      }
      expect(origin).toBe("https://pubmaxxing.com");
      const id = canonicalIds.shift() ?? "dpl_new";
      events.push(`live:${id}`);
      return id;
    };
    deps.sleep = async (ms) => {
      events.push("wait");
      await sleep(ms);
    };

    const receipt = await releaseProduction(deps, { pollMs: 10 });

    expect({ events, receipt }).toEqual({
      events: [
        "preflight", "deploy", "verify:immutable:dpl_new",
        `promote:${immutableUrl}:dpl_new`, "live:dpl_old", "wait", "live:dpl_new", "dispatch", "watch",
      ],
      receipt: { sha: SHA, deploymentId: "dpl_new", deploymentUrl: immutableUrl, smokeRunId: 77 },
    });
  });

  it("stages production values without moving domains before identity verification and promotion", async () => {
    const fixture = environmentHarness();
    const result = await releaseProduction(fixture.deps, { pollMs: 10 });
    const expectedEnv = {
      CRON_SECRET: "fixture-production-secret",
      NEXT_PUBLIC_SUPABASE_URL: "https://production-fixture.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-production-key",
    };
    expect(fixture.artifact()).toEqual({ buildEnv: expectedEnv, runtimeEnv: expectedEnv });
    expect(fixture.domainDeploymentId()).toBe("dpl_new");
    expect(fixture.events).toEqual(["preflight", "deploy", "identity", "promote", "live", "live", "dispatch", "watch"]);
    expect(result).toEqual({
      sha: SHA, deploymentId: "dpl_new", deploymentUrl: "https://pubmax-abc.vercel.app", smokeRunId: 77,
    });
  });

  it("keeps domains unchanged when the staged production deployment has no identity", async () => {
    const fixture = environmentHarness({ deploymentId: null });
    await expect(releaseProduction(fixture.deps)).rejects.toThrow(/named no deployment/);
    expect(fixture.domainDeploymentId()).toBe("dpl_old");
    expect(fixture.events).toEqual(["preflight", "deploy", "identity"]);
  });

  it("refuses a failed migration preflight before any upload or domain movement", async () => {
    const fixture = environmentHarness();
    fixture.deps.preflight = [{
      name: "migration ledger",
      run: async () => { throw new ReleaseRefusal("Production lacks a migration."); },
    }];
    await expect(releaseProduction(fixture.deps)).rejects.toThrow(/lacks a migration/);
    expect(fixture.artifact()).toBeNull();
    expect(fixture.domainDeploymentId()).toBe("dpl_old");
    expect(fixture.events).toEqual([]);
    expect(fixture.calls.every((call) => call.command === "git")).toBe(true);
  });

  it("refuses a HEAD that is not the tip of main", async () => {
    const { deps, calls } = harness();
    const base = deps.run;
    deps.run = async (command, args, options) =>
      command === "git" && args[1] === "origin/main"
        ? { status: 0, stdout: `${"c".repeat(40)}\n` }
        : base(command, args, options);
    await expect(releaseProduction(deps)).rejects.toThrow(/not origin\/main/);
    expect(calls.some((call) => call.command === "node")).toBe(false);
  });

  it("fails the release when the smoke suite fails", async () => {
    const { deps } = harness({ "gh run watch": { status: 1, stdout: "" } });
    await expect(releaseProduction(deps, { pollMs: 10 })).rejects.toBeInstanceOf(ReleaseRefusal);
    await expect(releaseProduction(harness({ "gh run watch": { status: 1, stdout: "" } }).deps, { pollMs: 10 })).rejects.toThrow(
      /smoke suite failed/,
    );
  });

  it("reports the released deployment unverified when A is replaced by B before the job starts", async () => {
    const { deps, calls, said } = harness();
    let dispatched = false;
    let live = "dpl_old";
    const base = deps.run;
    deps.run = async (command, args, options) => {
      if (command === "vercel" && args[0] === "promote") live = "dpl_new";
      if (command === "gh" && args[0] === "workflow") {
        dispatched = true;
        // Another release promotes B after A's dispatch and before its job starts.
        live = "dpl_b";
      }
      if (command === "gh" && args[0] === "run" && args[1] === "list") {
        calls.push({ command, args });
        return { status: 0, stdout: JSON.stringify([
          { databaseId: 77, headSha: SHA, createdAt: new Date(deps.now()).toISOString(), displayTitle: "Production smoke dpl_new" },
          { databaseId: 88, headSha: SHA, createdAt: new Date(deps.now() + 1).toISOString(), displayTitle: "Production smoke dpl_b" },
        ]) };
      }
      if (command === "gh" && args[0] === "run" && args[1] === "watch") {
        const input = calls.find((call) => call.args[0] === "workflow")?.args.find((arg) => arg.startsWith("deployment_id="));
        const expected = args[2] === "88" ? "dpl_b" : input?.slice("deployment_id=".length);
        const job = runBoundStep({ eventName: "workflow_dispatch", live, expected });
        calls.push({ command, args });
        return { status: job.status ?? 1, stdout: job.stdout };
      }
      return base(command, args, options);
    };
    deps.deploymentIdAt = async (origin) => (origin === "https://pubmax-abc.vercel.app" ? "dpl_new" : live);

    await expect(releaseProduction(deps, { pollMs: 10 })).rejects.toThrow(
      "https://pubmaxxing.com now serves dpl_b, not dpl_new. Smoke run 77 did not test the released deployment, so dpl_new is unverified.",
    );
    expect(dispatched).toBe(true);
    expect(calls.find((call) => call.args[1] === "watch")?.args[2]).toBe("77");
    expect(said.some((line) => /smoke suite passed/.test(line))).toBe(false);
  });
});

describe("prod-smoke.yml binds a dispatched run to the released deployment", () => {
  it("fails, never skips, when production serves another deployment", () => {
    const job = runBoundStep({ eventName: "workflow_dispatch", live: "dpl_b", expected: "dpl_a" });
    expect(job.status).toBe(1);
    expect(job.stdout).toContain("not the released deployment dpl_a");
    expect(job.stdout).toContain("unverified");
    expect(job.output).not.toContain("run=");
  });
});
