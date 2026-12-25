import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  LOCAL_DATA_REVISION,
  NO_DATA_REVISION_REFUSAL,
  requireDataRevision,
} from "@/lib/dataRevision.mjs";
import {
  REFUSED_DEPLOY_FLAGS,
  classifyPulledEnv,
  deployEnvFlags,
  refusedFlagReason,
} from "@/scripts/lib/previewProdEnv.mjs";
import { runDeployPreviewProdEnv, type DeployPreviewProdEnvDeps } from "@/scripts/deploy-preview-prod-env.mjs";

const ROOT = path.resolve(__dirname, "..");

describe("a build names its own data revision", () => {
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

  it("drops a [SENSITIVE] placeholder rather than inlining it into the bundle", () => {
    const { forwarded, sensitive } = classifyPulledEnv(PULLED);
    expect(forwarded.map(([name]) => name)).toEqual([
      "NEXT_PUBLIC_POSTHOG_HOST",
      "SUPABASE_PUBLISHABLE_KEY",
    ]);
    expect(sensitive).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
    expect(JSON.stringify(forwarded)).not.toContain("[SENSITIVE]");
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
});
