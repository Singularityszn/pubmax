import { afterEach, describe, expect, it, vi } from "vitest";

import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { addLinkAwareDestination } from "@/lib/addLink";
import {
  handleClaimRouteAfterSignIn,
  identityHandleForOwner,
} from "@/lib/identityClient";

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
    // The Plan that "Lock it in" asked to save.
    "/plan?resumePlanAction=50000000-0000-4000-8000-000000000001",
  ])("returns a new account to the route it opened: %s", async (door) => {
    const destination = await handleClaimRouteAfterSignIn(
      SESSION, door, storageWith(new Map()), requestAnswering(null),
    );
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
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

  it.each([
    "/map/bristol?sel=venue-bri-1ft7fge&drink=wine&contribute=price",
    "/map?sel=venue-uk-n946889300&contribute=price",
  ])("keeps the price form through a new account's handle claim: %s", async (door) => {
    const destination = await handleClaimRouteAfterSignIn(SESSION, door, storageWith(new Map()), requestAnswering(null));
    expect(destination).toBe(`/u/you?returnTo=${encodeURIComponent(door)}`);
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${destination}`)).toBe(door);
    await expect(handleClaimRouteAfterSignIn(SESSION, door, storageWith(new Map()), requestAnswering("alice"))).resolves.toBeNull();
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
});
