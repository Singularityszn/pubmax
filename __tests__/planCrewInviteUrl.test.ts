import { describe, expect, it } from "vitest";

import {
  planCrewSharePath,
  planInviteSharePath,
} from "@/lib/planCrewInviteUrl";

const PLAN_ID = "11111111-1111-4111-8111-111111111111";
const CLASSIC = "a".repeat(32);
const COLLAB = "b".repeat(64);

describe("planCrewSharePath", () => {
  it("attaches classic #invite= so WhatsApp guests can join", () => {
    expect(planCrewSharePath(PLAN_ID, CLASSIC)).toBe(
      `/plan/${PLAN_ID}#invite=${CLASSIC}`,
    );
  });

  it("refuses to mint a join URL without a classic invite token", () => {
    expect(planCrewSharePath(PLAN_ID, COLLAB)).toBe(`/plan/${PLAN_ID}`);
    expect(planCrewSharePath(PLAN_ID, "")).toBe(`/plan/${PLAN_ID}`);
  });
});

// ONE LINK (launch review 3.5): every host share sends the public invite page,
// with a host, never the plan id.
describe("planInviteSharePath and planInviteShareUrl", () => {
  it("shares the /invite page for a classic token", () => {
    expect(planInviteSharePath(CLASSIC)).toBe(`/invite/${CLASSIC}`);
    expect(planInviteSharePath(CLASSIC.toUpperCase())).toBe(`/invite/${CLASSIC}`);
  });
});
