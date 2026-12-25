import { describe, expect, it } from "vitest";

import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { addLinkAwareDestination } from "@/lib/addLink";
import {
  planAccountGate,
  planHandleClaimHref,
  planSignInHref,
  type PlanAccountGateInput,
} from "@/lib/planAccountGate";

const SIGNED_IN: PlanAccountGateInput = {
  signedIn: true,
  signedOut: false,
  identityResolved: true,
  identityUnavailable: false,
  handle: "karan",
  userId: "user-a",
  deviceOwner: null,
  deviceHandle: "",
};

describe("the planner's account gate", () => {
  it("opens the planner for an account with a claimed handle", () => {
    expect(planAccountGate(SIGNED_IN)).toBe("planner");
  });

  it("sends a signed-out visitor to sign in", () => {
    expect(planAccountGate({ ...SIGNED_IN, signedIn: false, signedOut: true, handle: null, userId: null })).toBe("sign-in");
  });

  it("opens at once on this account's own stored handle, before the server read", () => {
    const unread = { ...SIGNED_IN, identityResolved: false, handle: null };
    expect(planAccountGate({ ...unread, deviceOwner: "user-a", deviceHandle: "karan" })).toBe("planner");
    expect(planAccountGate({ ...unread, deviceOwner: "user-b", deviceHandle: "karan" })).toBe("pending");
    expect(planAccountGate({ ...unread, deviceOwner: null, deviceHandle: "karan" })).toBe("pending");
    expect(planAccountGate({ ...unread, deviceOwner: "user-a", deviceHandle: "" })).toBe("pending");
  });

  it("returns to the same planner address after sign-in and the handle claim", () => {
    const planner = "/plan?query=quiet%20pubs%20in%20soho";
    expect(planSignInHref(planner)).toBe(`/login?from=${encodeURIComponent(planner)}`);
    const claim = planHandleClaimHref(planner);
    expect(claim).toBe(`/u/you?returnTo=${encodeURIComponent(planner)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${claim}`)).toBe(planner);
  });

  it("keeps the comparison pubs through sign-in and handle setup", () => {
    const planner = "/plan?shortlist=1&comparison=venue-a%2Cvenue-b%2Cvenue-c";
    expect(new URL(planSignInHref(planner), "https://pubmaxxing.com").searchParams.get("from")).toBe(planner);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${planHandleClaimHref(planner)}`)).toBe(planner);
    expect(addLinkAwareDestination("signin", planner, "/u/you")).toBe(planner);
    expect(addLinkAwareDestination("signup", planner, "/u/you")).toBe(planHandleClaimHref(planner));
  });
});
