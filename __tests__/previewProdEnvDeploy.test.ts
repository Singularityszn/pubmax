import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  LOCAL_DATA_REVISION,
  NO_DATA_REVISION_REFUSAL,
  environmentDataRevision,
  requireDataRevision,
  resolveDataRevision,
  revisionFromCommitSha,
} from "@/lib/dataRevision.mjs";
import {
  REFUSED_DEPLOY_FLAGS,
  classifyPulledEnv,
  deployEnvFlags,
  isPlatformOwnedName,
  parsePulledEnvFile,
  refusedFlagReason,
} from "@/scripts/lib/previewProdEnv.mjs";
import { vercelCommand } from "@/scripts/lib/vercelCli.mjs";
import { runDeployPreviewProdEnv, type DeployPreviewProdEnvDeps } from "@/scripts/deploy-preview-prod-env.mjs";

const ROOT = path.resolve(__dirname, "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

describe("a build names its own data revision", () => {
  it("takes the release environment's answer first", () => {
    expect(
      environmentDataRevision({ VERCEL_DEPLOYMENT_ID: "dpl_abc", GITHUB_SHA: "b".repeat(40) }),
    ).toBe("dpl_abc");
    expect(environmentDataRevision({ VERCEL_GIT_COMMIT_SHA: "  " })).toBeNull();
  });

  it("falls back to the working tree, shortened so a deployment id stays legal", () => {
    const sha = "949e0592b9ac6b8ee2b6b375fd5c686171791a30";
    expect(revisionFromCommitSha(sha)).toBe("949e0592b9ac");
    expect(revisionFromCommitSha(sha)?.length ?? 0).toBeLessThanOrEqual(32);
    expect(resolveDataRevision({}, { workingTreeSha: `${sha}\n` })).toBe("949e0592b9ac");
  });

  it("uses the CLI build commit stamp when neither release metadata nor Git is available", () => {
    const env = { NODE_ENV: "production", PUBMAX_BUILD_COMMIT_SHA: "949e0592b9ac6b8ee2b6b375fd5c686171791a30" };
    expect(requireDataRevision(env)).toBe("949e0592b9ac");
    expect(requireDataRevision({ ...env, VERCEL_DEPLOYMENT_ID: "dpl_preview" })).toBe("dpl_preview");
    expect(requireDataRevision(env, { workingTreeSha: "be73f9de72c1" })).toBe("be73f9de72c1");
  });

  it("refuses a production build with an invalid CLI commit stamp and no other revision", () => {
    expect(() => requireDataRevision({ NODE_ENV: "production", PUBMAX_BUILD_COMMIT_SHA: "main" }))
      .toThrow(NO_DATA_REVISION_REFUSAL);
  });

  it("reads a branch name or an empty variable as no answer", () => {
    expect(revisionFromCommitSha("main")).toBeNull();
    expect(revisionFromCommitSha("")).toBeNull();
    expect(revisionFromCommitSha(undefined)).toBeNull();
  });

  it("refuses a production build that can name nothing, and only that one", () => {
    expect(() => requireDataRevision({ NODE_ENV: "production" }, { workingTreeSha: null }))
      .toThrow(NO_DATA_REVISION_REFUSAL);
    expect(requireDataRevision({}, { workingTreeSha: null })).toBe(LOCAL_DATA_REVISION);
    expect(
      requireDataRevision(
        { NODE_ENV: "production" },
        { workingTreeSha: "949e0592b9ac6b8ee2b6b375fd5c686171791a30" },
      ),
    ).toBe("949e0592b9ac");
  });

  it("publishes the CLI commit prefix in Next config, shard payloads and manifests", () => {
    const output = execFileSync(process.execPath, ["--input-type=module", "--eval", `
      import nextConfig from "./next.config.mjs";
      import {
        buildShardManifest,
        buildShardPayload,
        buildSpatialShardManifest,
      } from "./scripts/lib/slimShards.mjs";

      console.log(JSON.stringify({
        publicRevision: nextConfig("phase-production-build").env.NEXT_PUBLIC_SW_VERSION,
        shardRevision: buildShardPayload([]).revision,
        manifestRevision: buildShardManifest({ core: [], outer: new Map() }).revision,
        spatialManifestRevision: buildSpatialShardManifest(new Map()).revision,
      }));
    `], {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        PATH: "",
        NODE_ENV: "production",
        PUBMAX_BUILD_COMMIT_SHA: "949e0592b9ac6b8ee2b6b375fd5c686171791a30",
      },
    });
    const expectedRevision = "949e0592b9ac";
    expect(JSON.parse(output)).toEqual({
      publicRevision: expectedRevision,
      shardRevision: expectedRevision,
      manifestRevision: expectedRevision,
      spatialManifestRevision: expectedRevision,
    });
  });

  it("names a real production build revision from this worktree", () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
    expect(requireDataRevision({ NODE_ENV: "production" }, { workingTreeSha: head })).toBe(
      head.slice(0, 12),
    );
  });
});

describe("what a production-environment preview may carry", () => {
  const PULLED = [
    "# Created by Vercel CLI",
    'NEXT_PUBLIC_SUPABASE_URL="[SENSITIVE]"',
    'NEXT_PUBLIC_POSTHOG_HOST="https://eu.i.posthog.com"',
    'SUPABASE_SERVICE_ROLE_KEY="[SENSITIVE]"',
    'SUPABASE_PUBLISHABLE_KEY="sb_publishable_live"',
    'VERCEL_ENV="production"',
    'VERCEL_GIT_COMMIT_SHA=""',
    'TURBO_CACHE="remote:rw"',
    'NX_DAEMON="false"',
    "",
  ].join("\n");

  it("reads the CLI's own file shape and skips what it cannot read", () => {
    expect(parsePulledEnvFile('A="one"\n# note\nbroken\n=2\nB=two\n')).toEqual([
      ["A", "one"],
      ["B", "two"],
    ]);
  });

  it("drops a [SENSITIVE] placeholder rather than inlining it into the bundle", () => {
    const { forwarded, sensitive } = classifyPulledEnv(PULLED);
    expect(forwarded.map(([name]) => name)).toEqual([
      "NEXT_PUBLIC_POSTHOG_HOST",
      "SUPABASE_PUBLISHABLE_KEY",
    ]);
    expect(sensitive).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    expect(JSON.stringify(forwarded)).not.toContain("[SENSITIVE]");
  });

  it("leaves every platform-owned name to Vercel, VERCEL_ENV among them", () => {
    const { platform, forwarded } = classifyPulledEnv(PULLED);
    expect(platform).toContain("VERCEL_ENV");
    expect(platform).toContain("TURBO_CACHE");
    expect(platform).toContain("NX_DAEMON");
    expect(forwarded.map(([name]) => name)).not.toContain("VERCEL_ENV");
    expect(isPlatformOwnedName("VERCEL_OIDC_TOKEN")).toBe(true);
    expect(isPlatformOwnedName("SUPABASE_URL")).toBe(false);
  });

  it("carries each forwarded NAME to BOTH environments, never the value", () => {
    // A `NAME=value` argument sits in `ps` output and shell history; the CLI
    // resolves a bare `--env NAME` from the child's environment instead.
    expect(deployEnvFlags([["NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com"]])).toEqual([
      "--build-env",
      "NEXT_PUBLIC_POSTHOG_HOST",
      "--env",
      "NEXT_PUBLIC_POSTHOG_HOST",
    ]);
    expect(deployEnvFlags([["A", "secret-value"]]).join(" ")).not.toContain("secret-value");
  });
});

describe("the command that makes the preview", () => {
  it("refuses to promote and refuses a macOS prebuilt upload", () => {
    expect(refusedFlagReason(["--prod"])?.flag).toBe("--prod");
    expect(refusedFlagReason(["--prebuilt"])?.reason).toContain("sharp");
    expect(Object.keys(REFUSED_DEPLOY_FLAGS)).toContain("--production");
  });

  it("refuses a target in every spelling, so it cannot make a production deploy", () => {
    // `--target production` is a production deploy that skips release:prod.
    for (const args of [
      ["--target", "production"],
      ["--target=production"],
      ["--target=preview"],
      ["--yes", "--target", "preview"],
      ["-t", "production"],
      ["-t=production"],
    ]) {
      expect({ args, flag: refusedFlagReason(args)?.flag }).toEqual({
        args,
        flag: args.find((arg) => arg.startsWith("-t") || arg.startsWith("--target"))?.split("=")[0],
      });
    }
    expect(refusedFlagReason(["--target", "production"])?.reason).toContain("release:prod");
    expect(refusedFlagReason(["--yes", "--force"])).toBeNull();
    // A forwarded argument is never looked up on Object.prototype.
    expect(refusedFlagReason(["constructor", "__proto__=1"])).toBeNull();
  });

  it("runs one CLI, resolved in one place, at an exact version", () => {
    // release:prod runs this with production credentials, so npx never
    // resolves `latest`: a pinned semver, raised on purpose.
    expect(vercelCommand(["deploy"], {})).toEqual({
      command: "npx",
      args: ["-y", "vercel@62.1.0", "deploy"],
    });
    expect(vercelCommand(["deploy"], { PUBMAX_VERCEL_BIN: "/usr/local/bin/vercel" })).toEqual({
      command: "/usr/local/bin/vercel",
      args: ["deploy"],
    });
  });

  it("exposes the preview command through npm", () => {
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    expect(scripts["deploy:preview:prod-env"]).toBe("node scripts/deploy-preview-prod-env.mjs");
  });
});

describe("the deploy child's arguments and environment", () => {
  const PULLED = [
    "# Created by Vercel CLI",
    'NEXT_PUBLIC_SUPABASE_URL="[SENSITIVE]"',
    'NEXT_PUBLIC_POSTHOG_HOST="https://eu.i.posthog.com"',
    'SUPABASE_SERVICE_ROLE_KEY="[SENSITIVE]"',
    'SUPABASE_PUBLISHABLE_KEY="sb_publishable_live"',
    'VERCEL_ENV="production"',
    "",
  ].join("\n");

  function run(argv: string[] = [], boundary: Partial<DeployPreviewProdEnvDeps> = {}) {
    const spawns: { command: string; args: readonly string[]; options: Record<string, unknown> }[] =
      [];
    const logs: unknown[][] = [];
    const errors: unknown[][] = [];
    const code = runDeployPreviewProdEnv({
      argv,
      env: { NODE_ENV: "test", PUBMAX_VERCEL_BIN: "/opt/vercel", PATH: "/usr/bin" },
      spawn: (command, args, options) => {
        spawns.push({ command, args, options: options as Record<string, unknown> });
        return boundary.spawn?.(command, args, options) ?? { status: 0 };
      },
      readFile: boundary.readFile ?? (() => PULLED),
      execFile: () => "949e0592b9ac6b8ee2b6b375fd5c686171791a30\n",
      log: (...args) => { logs.push(args); },
      error: (...args) => { errors.push(args); },
      pulledEnvPath: path.join(ROOT, ".vercel", ".env.production.local"),
      root: ROOT,
    });
    return { code, spawns, output: [...logs, ...errors].flat().join("\n") };
  }

  it("hands each forwarded value to the deploy child through env, never argv", () => {
    const { code, spawns, output } = run();
    expect(code).toBe(0);
    // One spawn reads production, the second is the deploy itself.
    expect(spawns).toHaveLength(2);
    expect(spawns[0]?.command).toBe("/opt/vercel");
    expect(spawns[0]?.args).toEqual(["pull", "--yes", "--environment=production"]);

    const deploy = spawns[1];
    expect(deploy?.command).toBe(process.execPath);
    expect(deploy?.args).toEqual([
      path.join(ROOT, "scripts", "deploy-vercel.mjs"),
      "--build-env", "NEXT_PUBLIC_POSTHOG_HOST", "--env", "NEXT_PUBLIC_POSTHOG_HOST",
      "--build-env", "SUPABASE_PUBLISHABLE_KEY", "--env", "SUPABASE_PUBLISHABLE_KEY",
    ]);
    const argvText = deploy?.args.join(" ") ?? "";
    // Names ride on the command line so `ps` shows what, never what-for.
    expect(argvText).toContain("--build-env NEXT_PUBLIC_POSTHOG_HOST");
    expect(argvText).toContain("--env SUPABASE_PUBLISHABLE_KEY");
    // No value of any kind appears in argv.
    for (const value of [
      "https://eu.i.posthog.com",
      "sb_publishable_live",
      "[SENSITIVE]",
      "production",
    ]) {
      expect(argvText).not.toContain(value);
    }

    const childEnv = deploy?.options.env as NodeJS.ProcessEnv | undefined;
    expect(childEnv?.NEXT_PUBLIC_POSTHOG_HOST).toBe("https://eu.i.posthog.com");
    expect(childEnv?.SUPABASE_PUBLISHABLE_KEY).toBe("sb_publishable_live");
    // A [SENSITIVE] placeholder and a platform-owned name never reach the child.
    expect(childEnv?.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(childEnv?.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(childEnv?.VERCEL_ENV).toBeUndefined();
    // The operator's own environment still rides along.
    expect(childEnv?.PUBMAX_VERCEL_BIN).toBe("/opt/vercel");
    expect(output).toContain("NEXT_PUBLIC_POSTHOG_HOST, SUPABASE_PUBLISHABLE_KEY");
    expect(output).toContain("NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
    expect(output).not.toContain("https://eu.i.posthog.com");
    expect(output).not.toContain("sb_publishable_live");
  });

  it.each([
    ["--prod"], ["--production"], ["--prebuilt"],
    ["--target", "production"], ["--target=production"],
    ["--target=preview"], ["--yes", "--target", "preview"],
    ["-t", "production"], ["-t=production"],
  ])("exits before any spawn for refused arguments %j", (...argv) => {
    const { code, spawns } = run(argv);
    expect(code).toBe(1);
    expect(spawns).toHaveLength(0);
  });

  it("does not deploy after a failed environment pull", () => {
    const { code, spawns } = run([], { spawn: () => ({ status: 23 }) });
    expect(code).toBe(23);
    expect(spawns).toHaveLength(1);
  });

  it("does not deploy after an unreadable environment file", () => {
    const { code, spawns, output } = run([], {
      readFile: () => { throw new Error("fixture unreadable"); },
    });
    expect(code).toBe(1);
    expect(spawns).toHaveLength(1);
    expect(output).toContain("fixture unreadable");
  });

  it("returns a failed deploy's exit code", () => {
    const { code } = run([], {
      spawn: (command) => ({ status: command === process.execPath ? 24 : 0 }),
    });
    expect(code).toBe(24);
  });

  it.each(["pull", "deploy"])("reports a %s spawn error", (stage) => {
    const { code, output } = run([], {
      spawn: (command) => (command === process.execPath) === (stage === "deploy")
        ? { status: null, error: new Error("fixture executable unavailable") }
        : { status: 0 },
    });
    expect(code).toBe(1);
    expect(output).toContain("fixture executable unavailable");
  });
});
