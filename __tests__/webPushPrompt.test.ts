import { describe, expect, it } from "vitest";

import { shouldOfferWebPushPrompt } from "@/lib/webPushPrompt";

const eligible = {
  eligibleRuntime: true,
  alreadyEnabled: false,
  dismissedAtSeq: null,
  currentSeq: 1,
  triggeredThisDocument: true,
};

describe("installed-PWA Web Push prompt gate", () => {
  it("keeps Later dismissed until a later qualifying action", () => {
    expect(shouldOfferWebPushPrompt({ ...eligible, dismissedAtSeq: 1 })).toBe(false);
    expect(shouldOfferWebPushPrompt({ ...eligible, dismissedAtSeq: 2 })).toBe(false);
    expect(shouldOfferWebPushPrompt({ ...eligible, dismissedAtSeq: 1, currentSeq: 2 })).toBe(true);
  });
});
