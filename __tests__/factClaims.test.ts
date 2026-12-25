import { expect, it } from "vitest";

import { acceptedProposalFactSource } from "@/lib/factClaims";

it("builds a reviewed operator source from an accepted proposal", () => {
  expect(acceptedProposalFactSource({
    value: "Open till 1am",
    acceptedAt: 1_784_577_600_000,
    publisher: "operator:acct-1",
  })).toEqual({
    authority: "operator",
    value: "Open till 1am",
    observedAt: 1_784_577_600_000,
    publisher: "operator:acct-1",
    reviewed: true,
  });
});
