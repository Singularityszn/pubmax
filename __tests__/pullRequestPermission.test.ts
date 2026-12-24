import { expect, it } from "vitest";

import { isPullRequestPermissionError } from "@/scripts/lib/pullRequestPermission.mjs";

it("recognises the Actions PR-creation policy refusal", () => {
  expect(
    isPullRequestPermissionError(
      new Error("GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)"),
    ),
  ).toBe(true);
  expect(isPullRequestPermissionError(new Error("gh: not authenticated"))).toBe(false);
  expect(
    isPullRequestPermissionError(
      new Error("GraphQL: createPullRequest failed because repository input was invalid"),
    ),
  ).toBe(false);
});
