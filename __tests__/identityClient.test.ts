import { afterEach, describe, expect, it, vi } from "vitest";

import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { addLinkAwareDestination } from "@/lib/addLink";
import { priceAlertSignInReturnTo } from "@/lib/priceAlertIntent";
import { DEVICE_IDENTITY_CHANGED_EVENT } from "@/lib/deviceAccountIdentity";
import {
  emitIdentityHandleChanged,
  handleClaimRouteAfterSignIn,
  identityHandleForOwner,
  resolveCanonicalIdentity,
  syncDeviceHandle,
} from "@/lib/identityClient";

describe("device handle sync", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("announces a changed handle and stays quiet when the same handle lands again", () => {
    // Another tab signing in to the same account re-runs the canonical read. A
    // notice for the handle already here made /social re-ask for access and
    // close the composer that was open.
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });

    syncDeviceHandle(storage, "@Alice");
    expect(values.get("pubmax_handle")).toBe("alice");
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(dispatchEvent.mock.calls[0]?.[0]).toMatchObject({ type: DEVICE_IDENTITY_CHANGED_EVENT });

    syncDeviceHandle(storage, "alice");
    expect(dispatchEvent).toHaveBeenCalledTimes(1);

    syncDeviceHandle(storage, "bob");
    expect(values.get("pubmax_handle")).toBe("bob");
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
  });
});

describe("identity handle events", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts handle changes only for the current account", () => {
    const detail = { ownerId: "user-a", handle: "alice" };

    expect(identityHandleForOwner(detail, "user-a")).toBe("alice");
    expect(identityHandleForOwner(detail, "user-b")).toBeNull();
    expect(identityHandleForOwner(detail, null)).toBeNull();
  });

  it("rejects legacy unscoped handle events", () => {
    expect(identityHandleForOwner({ handle: "alice" }, "user-a")).toBeNull();
  });

  it("invalidates matching anonymous Round identity when claimed", () => {
    const values = new Map<string, string>([
      [
        "pubmax_round_anonymous_identity_v1",
        JSON.stringify({ owner: "anonymous", handle: "bob" }),
      ],
    ]);
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    vi.stubGlobal("window", {
      localStorage,
      dispatchEvent: vi.fn(),
    });

    emitIdentityHandleChanged({ ownerId: "user-bob", handle: "@Bob" });

    expect(values.has("pubmax_round_anonymous_identity_v1")).toBe(false);
  });

  it("preserves an unrelated anonymous Round identity after a claim", () => {
    const stored = JSON.stringify({ owner: "anonymous", handle: "alice" });
    const values = new Map<string, string>([
      ["pubmax_round_anonymous_identity_v1", stored],
    ]);
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    vi.stubGlobal("window", {
      localStorage,
      dispatchEvent: vi.fn(),
    });

    emitIdentityHandleChanged({ ownerId: "user-bob", handle: "bob" });

    expect(values.get("pubmax_round_anonymous_identity_v1")).toBe(stored);
  });

  it("resolves canonical identity with captured auth and clears its anonymous marker", async () => {
    const values = new Map<string, string>([
      [
        "pubmax_round_anonymous_identity_v1",
        JSON.stringify({ owner: "anonymous", handle: "bob" }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const request = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer token-a",
        );
        return Response.json({ handle: "Bob" });
      },
    );

    const result = await resolveCanonicalIdentity(
      "user-a",
      { access_token: "token-a", user: { id: "user-a" } } as never,
      storage,
      request,
    );

    expect(result).toEqual({
      ok: true,
      identity: { ownerId: "user-a", handle: "bob" },
    });
    expect(values.has("pubmax_round_anonymous_identity_v1")).toBe(false);
    expect(values.get("pubmax_handle")).toBe("bob");
  });
});

describe("post-callback handle claim routing", () => {
  const SESSION = {
    access_token: "token-a",
    user: { id: "user-a" },
  } as never;

  function storageWith(values: Map<string, string>) {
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

  function requestAnswering(handle: string | null) {
    return vi.fn(async () => Response.json({ handle }));
  }

  it.each([
    "/social?feed=nearby&area=camden",
    "/messages/50000000-0000-4000-8000-000000000001",
    "/activity",
    "/u/night_owl/people/followers",
    "/social/leaderboard?crew=50000000-0000-4000-8000-000000000001",
    "/social?tab=discover",
    "/tonight",
    // The Plan that "Save plan" asked to save.
    "/plan?resumePlanAction=50000000-0000-4000-8000-000000000001",
    "/add/night_owl",
  ])("returns a new account to the route it opened: %s", async (door) => {
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, door, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it("leaves a new pub owner on the business page", async () => {
    expect(await handleClaimRouteAfterSignIn(
      SESSION, "/business", storageWith(new Map()), requestAnswering(null),
    )).toBeNull();
  });

  it("keeps a single pub save through sign-in and handle setup", async () => {
    const door = "/pubs/venue-11wwbzz?wantToVisit=01234567-89ab-4def-8abc-012345678901";
    const claim = (url: string) => handleClaimRouteAfterSignIn(
      SESSION, url, storageWith(new Map()), requestAnswering(null),
    );
    const destination = await claim(door);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
    expect(await claim(`${door}&wantToVisit=second`)).toBe("/u/you");
  });

  it.each(["rank", "board"])("returns a new account to the #%s part of the pub page", async (section) => {
    const door = `/pubs/venue-11wwbzz#${section}`;
    const claim = (url: string) => handleClaimRouteAfterSignIn(
      SESSION, url, storageWith(new Map()), requestAnswering(null),
    );
    const destination = await claim(door);
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
    expect(addLinkAwareDestination("signup", door, "/u/you")).toBe(destination);
    for (const other of [`${door}x`, "/pubs/venue-11wwbzz#invite=secret", `/pubs/venue-11wwbzz?x=1#${section}`, `/map#${section}`]) {
      expect(await claim(other)).toBeNull();
    }
    for (const forged of [`//evil.example${door}`, `https://evil.example${door}`, `/pubs/../evil#${section}`, `/pubs/a/b#${section}`, `/pubs/a\\b#${section}`, `${door}\n`]) {
      expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com/u/you?returnTo=${encodeURIComponent(forged)}`)).toBeNull();
    }
  });

  it("returns a new account to the selected pub and explicit alert area", async () => {
    const door = priceAlertSignInReturnTo("venue-11wwbzz", "camden")!;
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, door, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it.each([
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "https://pubmaxxing.com/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/social?post=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery",
    "https://pubmaxxing.com/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery",
  ])("keeps the shared post through callback and handle claiming: %s", async (landedUrl) => {
    const door = landedUrl.replace("https://pubmaxxing.com", "");
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, landedUrl, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
    await expect(handleClaimRouteAfterSignIn(
      SESSION, landedUrl, storageWith(new Map()), requestAnswering("alice"),
    )).resolves.toBeNull();
  });

  it.each([
    "/pal/chat",
    "https://pubmaxxing.com/pal/chat",
    "/pal/chat?draft=quiet%20pub%20with%20a%20fire%20near%20soho",
    "https://pubmaxxing.com/pal/chat?draft=quiet%20pub%20with%20a%20fire%20near%20soho",
  ])("keeps Pal chat through callback and account claiming: %s", async (landedUrl) => {
    const door = landedUrl.replace("https://pubmaxxing.com", "");
    const destination = await handleClaimRouteAfterSignIn(
      SESSION,
      landedUrl,
      storageWith(new Map()),
      requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it.each([
    "/plan",
    "https://pubmaxxing.com/plan?occasion=birthday",
  ])("keeps the planner through callback and handle claiming: %s", async (landedUrl) => {
    const door = landedUrl.replace("https://pubmaxxing.com", "");
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, landedUrl, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it.each([
    "/invite/0123456789abcdef0123456789abcdef?rsvp=going",
    "/invite/0123456789abcdef0123456789abcdef?vote=venue-oyjara",
    "https://pubmaxxing.com/invite/0123456789abcdef0123456789abcdef",
  ])("keeps a crawl invite reply or shortlist choice through callback and handle claiming: %s", async (landedUrl) => {
    const door = landedUrl.replace("https://pubmaxxing.com", "");
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, landedUrl, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
  });

  it("keeps a tapped one-pub night through the claim", async () => {
    const door = "/social/crews/50000000-0000-4000-8000-000000000001?there=1";
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        door,
        storageWith(new Map()),
        requestAnswering(null),
      ),
    ).resolves.toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
  });

  it("routes a session with no claimed handle to /u/you", async () => {
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/map?area=soho",
        storageWith(new Map()),
        requestAnswering(null),
      ),
    ).resolves.toBe("/u/you");
  });

  it("keeps the Pint Drop door the new account landed on as the claim's return", async () => {
    // The Sign in door returns a brand-new account to the pub and price it was
    // logging. Routing it to the claim surface may not drop that door.
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/map?sel=venue-1&log=1&price=5.20",
        storageWith(new Map()),
        requestAnswering(null),
      ),
    ).resolves.toBe(`/u/you?returnTo=${encodeURIComponent("/map?sel=venue-1&log=1&price=5.20")}`);
  });

  it.each([
    "/map/bristol?sel=venue-bri-1ft7fge&drink=wine&contribute=price",
    "/map?sel=venue-uk-n946889300&contribute=price",
  ])("keeps the price form through a new account's handle claim: %s", async (door) => {
    const destination = await handleClaimRouteAfterSignIn(SESSION, door, storageWith(new Map()), requestAnswering(null));
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
    await expect(handleClaimRouteAfterSignIn(SESSION, door, storageWith(new Map()), requestAnswering("alice"))).resolves.toBeNull();
  });

  it.each([
    "/social/leagues/join/ABCDEFGH",
    "https://pubmaxxing.com/social/leagues/join/ABCDEFGH",
  ])("keeps the league invitation through callback and handle claiming: %s", async (landedUrl) => {
    const destination = await handleClaimRouteAfterSignIn(
      SESSION,
      landedUrl,
      storageWith(new Map()),
      requestAnswering(null),
    );
    expect(destination).toBe("/u/you?returnTo=%2Fsocial%2Fleagues%2Fjoin%2FABCDEFGH");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(
      "/social/leagues/join/ABCDEFGH",
    );
  });

  it.each([
    "/plan/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/map?sel=venue-a&table=8",
    "/social/leagues/join/ABCDEFG0",
    "/social/leagues/join/ABCDEFGH/extra",
    "/social/leagues/join/ABCDEFGH?next=/map",
    "/social?post=not-a-post",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&next=/map",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&post=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "/social?post=%61aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery&next=/map",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery&view=gallery",
    "/social?post=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=shared",
    "/social?post=%61aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&view=gallery",
    "/social?post=not-a-post&view=gallery",
  ])("does not carry an unrelated callback destination through claim: %s", async (destination) => {
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        destination,
        storageWith(new Map()),
        requestAnswering(null),
      ),
    ).resolves.toBe("/u/you");
  });

  it.each(["/map", "/social/leagues/join/ABCDEFGH"])("stays put when the account already has a handle: %s", async (landedUrl) => {
    const storage = storageWith(new Map());
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        landedUrl,
        storage,
        requestAnswering("alice"),
      ),
    ).resolves.toBeNull();
    expect(storage.getItem("pubmax_handle")).toBe("alice");
  });

  it("stays put on a device handle THIS account owns, without asking the server", async () => {
    const request = requestAnswering(null);
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/map",
        storageWith(
          new Map([
            ["pubmax_handle", "alice"],
            ["pubmax_account_owner", "user-a"],
          ]),
        ),
        request,
      ),
    ).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("asks the server when the device handle belongs to another account", async () => {
    // The founder's browser: @karan is still cached from the account that just
    // signed out. Taking it as proof skipped BOTH the canonical read and the
    // claim step, so the new account browsed under the old one's name.
    const request = requestAnswering(null);
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/map",
        storageWith(
          new Map([
            ["pubmax_handle", "karan"],
            ["pubmax_account_owner", "user-previous"],
          ]),
        ),
        request,
      ),
    ).resolves.toBe("/u/you");
    expect(request).toHaveBeenCalled();
  });

  it("asks the server when nobody stamped the device handle", async () => {
    const request = requestAnswering(null);
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/map",
        storageWith(new Map([["pubmax_handle", "karan"]])),
        request,
      ),
    ).resolves.toBe("/u/you");
    expect(request).toHaveBeenCalled();
  });

  it("never bounces a restored return fragment or the claim surface itself", async () => {
    const request = requestAnswering(null);
    await expect(
      handleClaimRouteAfterSignIn(
        SESSION,
        "/plan/abc#invite=SECRET-A",
        storageWith(new Map()),
        request,
      ),
    ).resolves.toBeNull();
    await expect(
      handleClaimRouteAfterSignIn(SESSION, "/u/you", storageWith(new Map()), request),
    ).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("treats a failed or unreadable server answer as no evidence", async () => {
    const failing = vi.fn(async () => new Response("nope", { status: 500 }));
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(
      handleClaimRouteAfterSignIn(SESSION, "/map", storageWith(new Map()), failing),
    ).resolves.toBeNull();
    await expect(
      handleClaimRouteAfterSignIn(SESSION, "/map", storageWith(new Map()), offline),
    ).resolves.toBeNull();
    await expect(
      handleClaimRouteAfterSignIn(null, "/map", storageWith(new Map()), failing),
    ).resolves.toBeNull();
  });
});
