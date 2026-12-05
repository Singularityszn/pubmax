import { describe, expect, it } from "vitest";

import {
  socialBoundaryCopy,
  socialInviteMessage,
  socialLoadingLabel,
  socialSurfaceName,
} from "@/lib/socialLaunch";

describe("Social stable launch", () => {
  it("uses live Social naming without a rollout flag", () => {
    expect(socialSurfaceName()).toBe("Social");
  });

  it("uses live Social copy for every boundary", () => {
    expect(socialBoundaryCopy("sign_in_required")).toBe("Sign in to use Social.");
    expect(socialInviteMessage()).toBe("Use Social.");
    expect(socialLoadingLabel()).toBe("Loading Social");
  });
});
