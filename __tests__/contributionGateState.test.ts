import { describe, expect, it } from "vitest";

import {
  contributionGateReducer,
  type ContributionGateState,
} from "@/components/identity/ContributionGateDialog";

describe("contribution gate account state", () => {
  it("ignores a response from the previous account", () => {
    const current: ContributionGateState = {
      userId: "user-b",
      mode: null,
      error: null,
    };

    expect(
      contributionGateReducer(current, {
        type: "show",
        userId: "user-a",
        mode: "onboarding_required",
        error: "Old account error.",
      }),
    ).toBe(current);
  });
});
