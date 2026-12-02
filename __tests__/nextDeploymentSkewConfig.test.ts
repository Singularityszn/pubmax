import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Next deployment skew configuration", () => {
  it.each([
    { release: { NODE_ENV: "test" as const }, expected: "local" },
    { release: { NEXT_PUBLIC_SW_VERSION: "release-fixed" }, expected: "release-fixed" },
    { release: { DEPLOYMENT_VERSION: "prebuilt-fixed" }, expected: "prebuilt-fixed" },
    {
      release: { PUBMAX_BUILD_COMMIT_SHA: "949e0592b9ac6b8ee2b6b375fd5c686171791a30" },
      expected: "949e0592b9ac",
    },
  ])("keeps $expected across independent build and server config loads", ({ release, expected }) => {
    const load = (phase: string) => JSON.parse(execFileSync(process.execPath, [
      "--input-type=module", "--eval",
      `import config from "./next.config.mjs";
       const { deploymentId, env } = config(process.argv[1]);
       console.log(JSON.stringify({ deploymentId, revision: env.NEXT_PUBLIC_SW_VERSION }));`,
      phase,
    ], {
      cwd: join(__dirname, ".."),
      encoding: "utf8",
      env: { PATH: "", NODE_ENV: "production", ...release },
    }));

    expect([
      load("phase-production-build"),
      load("phase-production-server"),
      load("phase-production-server"),
    ]).toEqual(Array(3).fill({ deploymentId: expected, revision: expected }));
  });
});
