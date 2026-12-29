import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("keeps Android Firebase configuration out of Git even on a configured build machine", () => {
  const config = "android/app/google-services.json";
  expect(execFileSync("git", ["ls-files", "--cached", "--", config], { encoding: "utf8" })).toBe("");
  expect(execFileSync("git", ["check-ignore", "--no-index", "--", config], { encoding: "utf8" }).trim()).toBe(config);
});
