// CLASS: links, redirects and return addresses.
// A path taken from outside either stays on this site and comes back to the
// page it left, or it is refused. It never leaves the origin and never carries
// a sign-in credential.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { check } from "./support";

const ORIGIN = "https://pubmaxxing.com";

// Paths an attacker or a broken client can send: dot segments, doubled
// slashes, another host, encoded slashes, backslashes and whitespace.
const pathPiece = fc.constantFrom(
  "/", "//", "..", ".", "map", "plan", "evil.example", "@evil.example", "%2f", "%2F%2F", "\\", "?next=", "#", " ", "\t", "%09", ":", "https:",
);
const hostilePath = fc.array(pathPiece, { maxLength: 8 }).map((pieces) => `/${pieces.join("")}`);

function expectOnThisSite(path: string): void {
  expect(path.startsWith("/")).toBe(true);
  expect(path.startsWith("//")).toBe(false);
  expect(path.includes("\\")).toBe(false);
  expect(new URL(path, ORIGIN).origin).toBe(ORIGIN);
}

describe("links and redirects: a path from outside stays on this site or is refused", () => {
  it("the address after sign-in stays on this origin", async () => {
    const { safeAuthNext } = await import("@/lib/authRedirect");
    await check(fc.property(fc.oneof(hostilePath, fc.string()), (raw) => {
      expectOnThisSite(safeAuthNext(raw, ORIGIN));
    }));
  });

  it("the arrival page after sign-in stays on this origin", async () => {
    const { arrivalDestination } = await import("@/lib/arrivalWelcome");
    await check(fc.property(fc.oneof(hostilePath, fc.string()), (from) => {
      expectOnThisSite(arrivalDestination("signin", from, "/account"));
    }));
  });

  it("an app link never carries a sign-in token into the app", async () => {
    const { nativeDeepLinkPath } = await import("@/lib/nativeDeepLinks");
    const page = fc.constantFrom("/map", "/tonight", "/near", "/plan", "/map/manchester", "/plan/abc");
    const token = fc.stringMatching(/^[A-Za-z0-9._-]{1,24}$/);
    const fragment = fc.oneof(
      fc.tuple(token, token).map(([access, refresh]) => `access_token=${access}&refresh_token=${refresh}`),
      token.map((refresh) => `refresh_token=${refresh}`),
      token.map((code) => `error=${code}&error_description=x`),
    );
    await check(fc.property(page, fragment, fc.boolean(), (path, hash, scheme) => {
      const link = scheme ? `pubmaxx://${path.slice(1)}#${hash}` : `${ORIGIN}${path}#${hash}`;
      const opened = nativeDeepLinkPath(link, { persistentStorage: null });
      expect(opened === null || !/(?:access_token|refresh_token|error)=/.test(opened)).toBe(true);
    }));
  });

  it("the sign-in return for a price form goes back to the map page it left", async () => {
    const { priceContributionSignInReturnTo } = await import("@/lib/priceContributionIntent");
    const { listEnabledCities } = await import("@/lib/cities");
    const cities = listEnabledCities().map((city) => city.id);
    const page = fc.oneof(fc.constant("/map"), fc.constantFrom(...cities).map((city) => `/map/${city}`));
    const venueId = fc.tuple(fc.constantFrom("n", "w", "r"), fc.integer({ min: 1, max: 9_999_999_999 })).map(([kind, ref]) => `venue-uk-${kind}${ref}`);
    await check(fc.property(page, venueId, fc.constantFrom("", "?sel=x", "?q=crown"), (path, id, search) => {
      const returnTo = priceContributionSignInReturnTo(`${ORIGIN}${path}${search}`, id);
      expect(returnTo).toBe(`${path}?sel=${id}&contribute=price`);
    }));
  });
});
