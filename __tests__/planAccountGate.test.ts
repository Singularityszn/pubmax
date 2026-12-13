import { describe, expect, it } from "vitest";

import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { addLinkAwareDestination } from "@/lib/addLink";
import { planShortlistVoteReturnPath } from "@/lib/planShortlistVoteReturn";
import {
  planAccountGate,
  planPubReturnPath,
  planPubReturn,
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

  it("sends an account with no handle to choose one", () => {
    expect(planAccountGate({ ...SIGNED_IN, handle: null })).toBe("claim");
  });

  it("waits while the session has not answered", () => {
    expect(planAccountGate({ ...SIGNED_IN, signedIn: false, identityResolved: false, handle: null, userId: null })).toBe("pending");
  });

  it("opens at once on this account's own stored handle, before the server read", () => {
    const unread = { ...SIGNED_IN, identityResolved: false, handle: null };
    expect(planAccountGate({ ...unread, deviceOwner: "user-a", deviceHandle: "karan" })).toBe("planner");
    expect(planAccountGate({ ...unread, deviceOwner: "user-b", deviceHandle: "karan" })).toBe("pending");
    expect(planAccountGate({ ...unread, deviceOwner: null, deviceHandle: "karan" })).toBe("pending");
    expect(planAccountGate({ ...unread, deviceOwner: "user-a", deviceHandle: "" })).toBe("pending");
  });

  it("offers a retry when the account read failed, never a sign-in or a claim", () => {
    expect(planAccountGate({ ...SIGNED_IN, identityResolved: false, identityUnavailable: true, handle: null })).toBe("unavailable");
  });

  it("carries a selected pub and city through both account doors", () => {
    const path = planPubReturnPath("/plan?build=1&city=manchester", { acceptedVenueId: "venue-xjf3n0", cityId: "london" });
    expect(path).toBe("/plan?build=1&city=manchester&add=venue-xjf3n0&addCity=london");
    expect(planPubReturn(path)).toEqual({ venueId: "venue-xjf3n0", cityId: "london" });
    expect(planPubReturn("/plan?build=1&add=bad%2Fid&addCity=london")).toBeNull();
    expect(planPubReturn("/plan?build=1&add=venue-xjf3n0&addCity=unknown")).toBeNull();
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${planHandleClaimHref(path)}`)).toBe(path);
  });

  it("returns to the same planner address after sign-in and the handle claim", () => {
    const planner = "/plan?query=quiet%20pubs%20in%20soho";
    expect(planSignInHref(planner)).toBe(`/login?from=${encodeURIComponent(planner)}`);
    const claim = planHandleClaimHref(planner);
    expect(claim).toBe(`/u/you?returnTo=${encodeURIComponent(planner)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${claim}`)).toBe(planner);
  });

  it("keeps a selected shared-invite pub through provider or email sign-in and handle setup", () => {
    const invite = planShortlistVoteReturnPath("0123456789abcdef0123456789abcdef", "pub-a")!;
    expect(planSignInHref(invite)).toBe(`/login?from=${encodeURIComponent(invite)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${planHandleClaimHref(invite)}`)).toBe(invite);
  });

  it("keeps the comparison pubs through sign-in and handle setup", () => {
    const planner = "/plan?shortlist=1&comparison=venue-a%2Cvenue-b%2Cvenue-c";
    expect(new URL(planSignInHref(planner), "https://pubmaxxing.com").searchParams.get("from")).toBe(planner);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${planHandleClaimHref(planner)}`)).toBe(planner);
    expect(addLinkAwareDestination("signin", planner, "/u/you")).toBe(planner);
    expect(addLinkAwareDestination("signup", planner, "/u/you")).toBe(planHandleClaimHref(planner));
  });
});
