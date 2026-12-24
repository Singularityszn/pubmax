import { describe, expect, it } from "vitest";

import {
  ADD_LINK_AUTO_PARAM,
  addLinkAwareDestination,
  ADD_LINK_COPY,
  ADD_LINK_RECEIPT_BODY,
  ADD_LINK_SURFACE,
  addLinkCreateCta,
  addLinkDoors,
  addLinkLanded,
  addLinkNextSteps,
  addLinkReceiptTitle,
  addLinkReturnTo,
  ADD_LINK_DOOR_TTL_MS,
  consumeAddLinkDoorTaken,
  markAddLinkDoorTaken,
  parseAddLinkAuto,
  shouldAutoAdd,
  type AddLinkAddOutcome,
  type AddLinkDoorOutcome,
} from "@/lib/addLink";
import { ANALYTICS_EVENTS, sanitizeEvent } from "@/lib/analyticsEvents";
import { defaultEmailAuthNext, HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { inviteReturnToFromUrl } from "@/lib/inviteReturnTo";

/** The login page's own call, so this walks the shipped thread. */
function loginDestination(intent: "signin" | "signup", from: string | null): string {
  return addLinkAwareDestination(intent, from, HANDLE_CLAIM_NEXT);
}

function fromParam(href: string): string | null {
  return new URL(href, "https://pubmaxxing.com").searchParams.get("from");
}

describe("add-link doors", () => {
  it("sends both doors back to the add page with the add already chosen", () => {
    const doors = addLinkDoors("karan");
    expect(doors).not.toBeNull();
    expect(doors?.createHref).toBe("/login?mode=signup&from=%2Fadd%2Fkaran%3Fauto%3D1");
    expect(doors?.signInHref).toBe("/login?mode=signin&from=%2Fadd%2Fkaran%3Fauto%3D1");
  });

  it("normalises the handle it was given", () => {
    expect(addLinkReturnTo("@Karan")).toBe("/add/karan?auto=1");
    expect(addLinkReturnTo("  ")).toBeNull();
    expect(addLinkDoors("!!")).toBeNull();
  });

  it("reads only an explicit auto=1", () => {
    expect(ADD_LINK_AUTO_PARAM).toBe("auto");
    expect(parseAddLinkAuto("1")).toBe(true);
    expect(parseAddLinkAuto("0")).toBe(false);
    expect(parseAddLinkAuto(null)).toBe(false);
    expect(parseAddLinkAuto("true")).toBe(false);
  });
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

  it("keeps a known area through signup and the handle claim, and refuses any other query", () => {
    expect(loginDestination("signup", "/near?patch=soho")).toBe("/u/you?returnTo=%2Fnear%3Fpatch%3Dsoho");
    expect(accountClaimReturnToFromUrl("https://pubmaxxing.com/u/you?returnTo=%2Fnear%3Fpatch%3Dsoho")).toBe("/near?patch=soho");
    for (const raw of ["/near?patch=nowhere", "/near?patch=soho&next=//evil.test", "//near?patch=soho"]) {
      expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(raw)}`)).toBeNull();
    }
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
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/social?post=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery",
    "/social?post=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA&view=gallery",
  ])("keeps the exact shared post through both login doors and account claiming: %s", (door) => {
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    const claimUrl = `https://pubmaxxing.com${destination}`;
    expect(defaultEmailAuthNext(claimUrl)).toBe(destination);
    expect(accountClaimReturnToFromUrl(claimUrl)).toBe(door);
  });

  it.each([
    "https://evil.test/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "https://pubmaxxing.com/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "//evil.test/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/social?post=not-a-post",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&next=https://evil.test",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&post=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa#outside",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\\outside",
    "/social?post=%61aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/ignored/../social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery&next=https://evil.test",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery&view=gallery",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=shared",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery#outside",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery\\outside",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=%67allery",
    "/social?post=%61aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery",
    "/social?post=not-a-post&view=gallery",
  ])("does not retain an unsupported shared post through signup: %s", (door) => {
    expect(loginDestination("signup", door)).toBe("/u/you");
    const claimUrl = `https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`;
    expect(accountClaimReturnToFromUrl(claimUrl)).toBeNull();
    expect(defaultEmailAuthNext(claimUrl)).toBe("/u/you");
  });

  it.each([
    "/pal/chat",
    `/pal/chat?draft=${encodeURIComponent("quiet pub with a fire near soho")}`,
    `/pal/chat?draft=${encodeURIComponent("A fire & food? £6 + a pint near Soho")}`,
    `/pal/chat?draft=${"a".repeat(500)}`,
  ])("keeps Pal chat through both login doors and account claiming: %s", (door) => {
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it.each([
    "/plan",
    "/plan?occasion=birthday",
    `/plan?query=${encodeURIComponent("quiet pubs near Soho")}`,
  ])("keeps the planner through both login doors and the handle claim: %s", (door) => {
    expect(loginDestination("signin", door)).toBe(door);
    const destination = loginDestination("signup", door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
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

  it.each([
    "/invite/0123456789abcdef0123456789abcdef?rsvp=going&next=/login",
    "/invite/0123456789abcdef0123456789abcdef#rsvp",
    "/invite/not-a-token?rsvp=going",
  ])("does not keep another invite address through sign-up: %s", (door) => {
    expect(loginDestination("signup", door)).toBe("/u/you");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`)).toBeNull();
  });

  it.each([
    "//evil.test/plan",
    "https://evil.test/plan",
    "/plan#compare-pubs",
    "/plans",
    "/plan/extra",
    "/plan/../login",
    "/plan\\evil",
  ])("does not treat another address as the planner: %s", (door) => {
    expect(loginDestination("signup", door)).toBe("/u/you");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`)).toBeNull();
  });

  it.each([
    "//evil.test/pal/chat",
    "https://evil.test/pal/chat",
    "/pal/chat?returnTo=https://evil.test",
    "/pal/chat#outside",
    "/pal/chat/extra",
    "/pal/../login",
    "/pal/../pal/chat?draft=question",
    "/pal/chat?draft=one&draft=two",
    "/pal/chat?draft=question&next=https://evil.test",
    "/pal/chat?draft=question#outside",
    "/pal/chat?draft=question\\outside",
    "/pal/chat?draft=",
    "/pal/chat?draft=%20%20",
    `/pal/chat?draft=${"a".repeat(501)}`,
  ])("does not retain an unsupported Pal return through signup: %s", (door) => {
    expect(loginDestination("signup", door)).toBe("/u/you");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(door)}`)).toBeNull();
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

  it("returns a sign-in straight to the add page", () => {
    const from = fromParam(addLinkDoors("karan")!.signInHref);
    expect(loginDestination("signin", from)).toBe("/add/karan?auto=1");
  });

  it("routes a sign-up through the claim surface and back out again", () => {
    const from = fromParam(addLinkDoors("karan")!.createHref);
    // A new account has no handle, so the claim surface owns the next step -
    // and it hands the person back to the add link when it is done.
    const destination = loginDestination("signup", from);
    expect(destination).toBe("/u/you?returnTo=%2Fadd%2Fkaran%3Fauto%3D1");
    expect(
      inviteReturnToFromUrl(`https://pubmaxxing.com${destination}`),
    ).toBe("/add/karan?auto=1");
  });

  it.each(["", "&pintDropReturn=daea85e1-3307-492c-9c64-294533f770bc"])("routes a sign-up from the Pint Drop composer back to the pub and price: %s", (handoff) => {
    // The composer's "Sign in to post" opens the sign-in door, and a stranger
    // reads "New here" as theirs. Both doors must end on the same composer.
    const door = `/map?sel=venue-12ino21&log=1&price=5.20${handoff}`;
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

  it("leaves an ordinary login untouched", () => {
    expect(loginDestination("signup", "/map")).toBe("/u/you");
    expect(loginDestination("signin", "/map")).toBe("/map");
    expect(loginDestination("signin", null)).toBe("/u/you");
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

  it("adds when the viewer has landed back with an account", () => {
    expect(shouldAutoAdd({ ...base, doorTaken: true })).toBe(true);
  });

  it("refuses a crafted auto=1 that never took a door in this tab", () => {
    expect(shouldAutoAdd({ ...base, doorTaken: false })).toBe(false);
    expect(shouldAutoAdd(base)).toBe(false);
  });

  it("never runs twice", () => {
    expect(
      shouldAutoAdd({
        ...base,
        attemptedAccountIds: new Set(["account-a"]),
      }),
    ).toBe(false);
  });

  it("keeps the attempt guard scoped to its account", () => {
    const attemptedAccountIds = new Set(["account-a"]);
    expect(shouldAutoAdd({ ...base, doorTaken: true, attemptedAccountIds })).toBe(false);
    expect(
      shouldAutoAdd({
        ...base,
        doorTaken: true,
        accountId: "account-b",
        attemptedAccountIds,
      }),
    ).toBe(true);
  });

  it("waits for the live session rather than a device cache", () => {
    expect(shouldAutoAdd({ ...base, identityResolved: false })).toBe(false);
    expect(shouldAutoAdd({ ...base, viewerHandle: null })).toBe(false);
  });

  it("refuses a signed-out viewer carrying a cached handle", () => {
    expect(shouldAutoAdd({ ...base, accountId: null })).toBe(false);
  });

  it("refuses without the flag, and refuses your own link", () => {
    expect(shouldAutoAdd({ ...base, auto: false })).toBe(false);
    expect(shouldAutoAdd({ ...base, viewerHandle: "karan" })).toBe(false);
    expect(shouldAutoAdd({ ...base, viewerHandle: "@Karan" })).toBe(false);
  });
});

describe("what the add surface says and reports", () => {
  it("names the friend in the one primary action and in the receipt", () => {
    expect(addLinkCreateCta("karan", "Karan M")).toBe("Create account and add Karan M");
    expect(addLinkReceiptTitle("karan", "Karan M")).toBe("Karan M is in your lot.");
    expect(addLinkCreateCta("karan", "  ")).toBe("Create account and add @karan");
    expect(addLinkReceiptTitle("karan")).toBe("@karan is in your lot.");
  });

  it("offers a way onward from the receipt, including the friend", () => {
    const steps = addLinkNextSteps("karan");
    expect(steps.map((step) => step.href)).toEqual(["/map", "/near", "/u/karan"]);
    expect(steps.every((step) => step.label.trim().length > 0)).toBe(true);
  });

  // THE PROMISE THE ADD LINK MAKES HAS TO BE ONE THE PRODUCT KEEPS. The copy
  // used to say adding somebody put "their nights, drops and check-ins" into
  // Your lot. That list is not reachable: the lot feed tab lived on /feed, which
  // `next.config.mjs` answers with a permanent redirect to /social, and /social
  // carries a posts tab and a discover tab and no activity lane. The roadmap's
  // activity-history layer is what would make the old sentence true, and it is
  // sequenced after this wave.
  it("promises no feed of a friend's nights, on the offer or on the receipt", () => {
    const lines = [...Object.values(ADD_LINK_COPY), ADD_LINK_RECEIPT_BODY];
    for (const line of lines) {
      expect(line).not.toMatch(/land in Your lot/i);
      expect(line).not.toMatch(/show up in Your lot/i);
      expect(line).not.toMatch(/nights, drops and check-ins/i);
    }
  });

  it("says out loud that there is no such feed, and what a lot does open", () => {
    expect(ADD_LINK_COPY.lotMeans).toMatch(/no feed of everybody's nights/i);
    expect(ADD_LINK_COPY.lotMeans).toMatch(/private/i);
    expect(ADD_LINK_COPY.signedIn).toMatch(/mutual/i);
    expect(ADD_LINK_RECEIPT_BODY).toMatch(/each other's lot/i);
  });

  it("lands the add as mates only when they had already added the viewer", () => {
    // A tap on somebody who added the viewer first completes the pair.
    expect(addLinkLanded(true, "follows_you")).toBe("mates");
    expect(addLinkLanded(true, "mates")).toBe("mates");
    expect(addLinkLanded(true, "none")).toBe("following");
    expect(addLinkLanded(true, null)).toBe("following");
    // No tap: the two may already stand that way when the link opens.
    expect(addLinkLanded(false, "mates")).toBe("mates");
    expect(addLinkLanded(false, "following")).toBe("following");
    expect(addLinkLanded(false, "follows_you")).toBeNull();
    expect(addLinkLanded(false, "none")).toBeNull();
    expect(addLinkLanded(false, null)).toBeNull();
  });

  it("keeps the house voice: no em dash, no exclamation", () => {
    const lines = [
      ...Object.values(ADD_LINK_COPY),
      ADD_LINK_RECEIPT_BODY,
      addLinkCreateCta("karan", "Karan M"),
      addLinkReceiptTitle("karan", "Karan M"),
      ...addLinkNextSteps("karan").map((step) => step.label),
    ];
    for (const line of lines) {
      expect(line).not.toContain("—");
      expect(line).not.toContain("!");
    }
  });

  it("registers three events that carry no handle", () => {
    expect(ANALYTICS_EVENTS.add_link_viewed).toEqual(["surface"]);
    expect(ANALYTICS_EVENTS.add_link_signup_started).toEqual(["surface", "outcome"]);
    expect(ANALYTICS_EVENTS.add_link_added).toEqual(["surface", "outcome"]);
    expect(ADD_LINK_SURFACE).toBe("add-link");
  });

  it("carries every outcome the surface reports through the rail", () => {
    // A dropped `outcome` reads in the funnel as an event that lost its prop,
    // so the refusal has to survive `sanitizeEvent` beside the other two.
    const outcomes: AddLinkAddOutcome[] = ["added", "failed", "unavailable"];
    for (const outcome of outcomes) {
      expect(
        sanitizeEvent("add_link_added", { surface: ADD_LINK_SURFACE, outcome }),
      ).toEqual({ name: "add_link_added", props: { surface: ADD_LINK_SURFACE, outcome } });
    }

    const doors: AddLinkDoorOutcome[] = ["create", "signin"];
    for (const outcome of doors) {
      expect(
        sanitizeEvent("add_link_signup_started", { surface: ADD_LINK_SURFACE, outcome }),
      ).toEqual({
        name: "add_link_signup_started",
        props: { surface: ADD_LINK_SURFACE, outcome },
      });
    }
  });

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

  it("is one-shot: a door writes it, the add consumes it, a stranger cannot reuse it", () => {
    const storage = memoryStorage();
    const now = 1_000;
    expect(consumeAddLinkDoorTaken(storage, now, "karan")).toBe(false);
    markAddLinkDoorTaken(storage, now, "karan");
    expect(consumeAddLinkDoorTaken(storage, now + 1_000, "karan")).toBe(true);
    expect(consumeAddLinkDoorTaken(storage, now + 2_000, "karan")).toBe(false);
  });

  it("counts only for the handle the door was taken for", () => {
    const storage = memoryStorage();
    const now = 1_000;
    markAddLinkDoorTaken(storage, now, "karan");

    // A crafted /add/<anyone>?auto=1 on the same device took no door of its own.
    expect(consumeAddLinkDoorTaken(storage, now, "stranger")).toBe(false);
    expect(consumeAddLinkDoorTaken(storage, now, "@Karan")).toBe(true);
  });

  it("goes stale, so a leftover marker cannot auto-follow tomorrow", () => {
    const storage = memoryStorage();
    markAddLinkDoorTaken(storage, 1_000, "karan");

    expect(consumeAddLinkDoorTaken(storage, 1_000 + ADD_LINK_DOOR_TTL_MS, "karan")).toBe(
      false,
    );
  });
});

describe("mutual add continuation", () => {
  it("preserves the capability through sign-in and account setup", () => {
    const token = "a".repeat(64);
    const doors = addLinkDoors("mate", token)!;
    const from = fromParam(doors.createHref)!;
    expect(from).toBe(`/add/mate?t=${token}&auto=1`);
    expect(loginDestination("signup", from)).toContain(encodeURIComponent(from));
    expect(addLinkReturnTo("mate", "invalid")).toBe("/add/mate?auto=1");
  });
});
