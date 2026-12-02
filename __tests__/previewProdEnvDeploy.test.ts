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
import { VERCEL_CLI_VERSION, vercelCommand } from "@/scripts/lib/vercelCli.mjs";
import { runDeployPreviewProdEnv } from "@/scripts/deploy-preview-prod-env.mjs";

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
    expect(VERCEL_CLI_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(vercelCommand(["deploy"], {})).toEqual({
      command: "npx",
      args: ["-y", `vercel@${VERCEL_CLI_VERSION}`, "deploy"],
    });
    expect(read("scripts/lib/vercelCli.mjs")).not.toContain("vercel@latest");
    expect(vercelCommand(["deploy"], { PUBMAX_VERCEL_BIN: "/usr/local/bin/vercel" })).toEqual({
      command: "/usr/local/bin/vercel",
      args: ["deploy"],
    });
    expect(read("scripts/deploy-vercel.mjs")).toContain('from "./lib/vercelCli.mjs"');
  });

  it("is one npm script, and it deploys through the command that stamps the commit", () => {
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    expect(scripts["deploy:preview:prod-env"]).toBe("node scripts/deploy-preview-prod-env.mjs");
    const source = read("scripts/deploy-preview-prod-env.mjs");
    expect(source).toContain("deploy-vercel.mjs");
    expect(source).toContain("--environment=production");
    // Never a promotion, and never a prebuilt upload from this machine.
    expect(source).not.toContain('"--prod"');
    expect(source).not.toContain("--prebuilt\"");
  });

  it("prints names, never values, and never puts a value on a command line", () => {
    const source = read("scripts/deploy-preview-prod-env.mjs");
    expect(source).toContain("forwarded.map(([name]) => name).join");
    expect(source).not.toMatch(/console\.log\([^)]*forwarded\[0\]\[1\]/);
    // The deploy child's argv carries names only; values ride in `env`.
    // Proven behaviourally in "the deploy child's arguments" below.
    expect(source).not.toContain("${name}=${value}");
  });

  it("is documented with the exact command", () => {
    const runbook = read("docs/DEPLOYMENT.md");
    expect(runbook).toContain("npm run deploy:preview:prod-env");
    expect(runbook).toContain("[SENSITIVE]");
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

  function run(argv: string[] = []) {
    const spawns: { command: string; args: readonly string[]; options: Record<string, unknown> }[] =
      [];
    const code = runDeployPreviewProdEnv({
      argv,
      env: { NODE_ENV: "test", PUBMAX_VERCEL_BIN: "/opt/vercel", PATH: "/usr/bin" },
      spawn: (command, args, options) => {
        spawns.push({ command, args, options: options as Record<string, unknown> });
        return { status: 0 };
      },
      readFile: () => PULLED,
      execFile: () => "949e0592b9ac6b8ee2b6b375fd5c686171791a30\n",
      log: () => {},
      error: () => {},
      pulledEnvPath: "/tmp/pulled.env",
      root: "/tmp/root",
    });
    return { code, spawns };
  }

  it("hands each forwarded value to the deploy child through env, never argv", () => {
    const { code, spawns } = run();
    expect(code).toBe(0);
    // One spawn reads production, the second is the deploy itself.
    expect(spawns).toHaveLength(2);
    expect(spawns[0]?.command).toBe("/opt/vercel");
    expect(spawns[0]?.args).toEqual(["pull", "--yes", "--environment=production"]);

    const deploy = spawns[1];
    expect(deploy?.command).toBe(process.execPath);
    expect(deploy?.args[0]).toBe(path.join("/tmp/root", "scripts", "deploy-vercel.mjs"));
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
  });

  it("exits before any spawn when the arguments are refused", () => {
    const { code, spawns } = run(["--prod"]);
    expect(code).toBe(1);
    expect(spawns).toHaveLength(0);
  });
});

describe("a dynamic data path does not widen the trace to the whole project", () => {
  it("marks every process.cwd() the OSM index assembles a path from", () => {
    // Comment lines mention the call by name, so read the code alone.
    const source = read("lib/venueIndexOsm.ts")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    const cwdReads = source.match(/process\.cwd\(\)/g) ?? [];
    const marked = source.match(/\/\* turbopackIgnore: true \*\/ process\.cwd\(\)/g) ?? [];
    expect(cwdReads.length).toBeGreaterThan(0);
    expect(marked.length).toBe(cwdReads.length);
  });
});
