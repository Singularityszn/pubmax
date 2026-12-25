import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetMemoryProfileWithdrawals,
} from "@/lib/accountPublicAccess.server";
import { publicProfileRouteWithholdsNotFound } from "@/lib/profilePublicRoute.server";
import { __resetMemoryProfiles } from "@/lib/profileStore";

describe("public profile route withholding", () => {
  beforeEach(() => {
    __resetMemoryProfiles();
    __resetMemoryProfileWithdrawals();
  });

  it("withholds identity-policy blocks such as karansdad", () => {
    expect(publicProfileRouteWithholdsNotFound("karansdad")).toBe(true);
  });
});
