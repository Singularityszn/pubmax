import { describe, expect, it } from "vitest";

import {
  addLinkAwareDestination,
  ADD_LINK_SURFACE,
  consumeAddLinkDoorTaken,
  markAddLinkDoorTaken,
  shouldAutoAdd,
} from "@/lib/addLink";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import { defaultEmailAuthNext, HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";

/** The login page's own call, so this walks the shipped thread. */
function loginDestination(intent: "signin" | "signup", from: string | null): string {
  return addLinkAwareDestination(intent, from, HANDLE_CLAIM_NEXT);
}

describe("a shared Vibes listing returns through sign-in and account setup", () => {
  const path = "/tonight/listing/quiz-1";
  for (const door of [path, path + "?at=2027-06-06T18%3A45%3A00Z", path + "?on=2027-06-06"]) {
    it(door, () => {
      expect(loginDestination("signin", door)).toBe(door);
      const next = loginDestination("signup", door);
      expect(accountClaimReturnToFromUrl("https://pubmaxxing.com" + next)).toBe(door);
      expect(defaultEmailAuthNext("https://pubmaxxing.com" + next)).toBe(next);
    });
  }

  it.each(["/extra", "?token=private", "?at=4", "?on=2027-02-30", "?on=2027-06-06&on=2027-06-07", "#going"])(
    "rejects a listing with %s", suffix => {
      const door = path + suffix;
      expect(accountClaimReturnToFromUrl("https://pubmaxxing.com/u/you?returnTo=" + encodeURIComponent(door))).toBeNull();
      expect(loginDestination("signup", door)).toBe(HANDLE_CLAIM_NEXT);
      expect(loginDestination("signin", door)).toBe(HANDLE_CLAIM_NEXT);
    },
  );
});

it("a new pub owner goes on to the pub form, not to a drinker's profile", () => {
  expect(loginDestination("signup", "/business?scan=abc")).toBe("/business?scan=abc");
  expect(loginDestination("signup", "/businesses")).toBe(HANDLE_CLAIM_NEXT);
});

describe("the add link survives account creation", () => {
  it.each([
    "/plan?src=lane&resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc",
    "/plan/6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc#share",
  ])("preserves a pending Plan action through signup and an optional handle claim: %s", (door) => {
    expect(loginDestination("signin", door)).toBe(door);
    expect(loginDestination("signup", door)).toBe(door);
    const claimUrl = `https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`;
    expect(accountClaimReturnToFromUrl(claimUrl)).toBe(door);
    expect(defaultEmailAuthNext(claimUrl)).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
  });

  it.each([
    "//evil.test/plan?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc",
    "/other/../plan?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc",
    "/plan/not-a-plan?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc",
    "/plan?resumePlanAction=wrong",
    "/plan?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc&resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc",
    "/plan?resumePlanAction=daea85e1-3307-492c-9c64-294533f770bc#outside",
  ])("rejects an invalid Plan continuation through signup: %s", (door) => {
    expect(loginDestination("signup", door)).toBe("/u/you");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`)).toBeNull();
  });

  it.each([
    "/invite/0123456789abcdef0123456789abcdef",
    "/invite/0123456789abcdef0123456789abcdef?rsvp=going",
    "/invite/0123456789abcdef0123456789abcdef?rsvp=maybe",
    "/invite/0123456789abcdef0123456789abcdef?rsvp=declined",
  ])("keeps a crawl invite reply through both login doors and the handle claim: %s", (door) => {
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it("keeps a league invitation through both login doors and handle claiming", () => {
    const invitation = "/social/leagues/join/ABCDEFGH";
    expect(loginDestination("signin", invitation)).toBe(invitation);
    const destination = loginDestination("signup", invitation);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(invitation)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(invitation);
    for (const invalid of ["//evil.test/social/leagues/join/ABCDEFGH", "/social/leagues/join/ABCDEFGH/extra", "/social/leagues/join/ABCDEFGH?next=/map", "/social/leagues/join/ABCDEFG0"]) {
      expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(invalid)}`)).toBeNull();
    }
  });

  it.each([
    "log=1&price=5.20",
    "log=1&price=5.20&pintDropReturn=daea85e1-3307-492c-9c64-294533f770bc",
    "drink=wine&contribute=price",
  ])("routes a sign-up from a price form back to the pub: %s", (form) => {
    // The composer's "Sign in to post" opens the sign-in door, and a stranger
    // reads "Create account" as theirs. Both doors must end on the same composer.
    const door = `/map?sel=venue-12ino21&${form}`;
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it("routes a sign-up from a tapped one-pub night back to that night", () => {
    const door = "/social/crews/50000000-0000-4000-8000-000000000001?there=1";
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });
});

describe("the add on arrival happens once", () => {
  const base = {
    auto: true,
    accountId: "account-a",
    identityResolved: true,
    viewerHandle: "newdrinker",
    target: "karan",
    attemptedAccountIds: new Set<string>(),
  };

  it("refuses a crafted auto=1 that never took a door in this tab", () => {
    expect(shouldAutoAdd({ ...base, doorTaken: false })).toBe(false);
    expect(shouldAutoAdd(base)).toBe(false);
  });

  it("refuses a signed-out viewer carrying a cached handle", () => {
    expect(shouldAutoAdd({ ...base, accountId: null })).toBe(false);
  });
});

describe("what the add surface says and reports", () => {

  it("still drops a handle, whatever the outcome says", () => {
    expect(
      sanitizeEvent("add_link_added", {
        surface: ADD_LINK_SURFACE,
        outcome: "added",
        handle: "karan",
      }),
    ).toEqual({
      name: "add_link_added",
      props: { surface: ADD_LINK_SURFACE, outcome: "added" },
    });
  });
});

describe("the add-link door marker", () => {
  function memoryStorage() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
  }

  it("counts only for the handle the door was taken for", () => {
    const storage = memoryStorage();
    const now = 1_000;
    markAddLinkDoorTaken(storage, now, "karan");

    // A crafted /add/<anyone>?auto=1 on the same device took no door of its own.
    expect(consumeAddLinkDoorTaken(storage, now, "stranger")).toBe(false);
    expect(consumeAddLinkDoorTaken(storage, now, "@Karan")).toBe(true);
  });
});
