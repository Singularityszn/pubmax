import { afterEach, describe, expect, it, vi } from "vitest";

import { getCityCapabilityProfile } from "@/lib/cityCapabilities";
import {
  PLACES_PATH,
  filterPlacesCityRows,
  placesCityRows,
  placesShouldSearchTowns,
  placesTownResults,
} from "@/lib/places";
import { normaliseUkPlaceQuery, type UkPlace } from "@/lib/ukPlaceSearch";

vi.mock("next/navigation", () => ({
  usePathname: () => PLACES_PATH,
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/components/nav/SiteNavMore", () => ({
  default: () => null,
  siteNavMoreItems: () => [],
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));

type WindowLike = { localStorage: Storage };

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

afterEach(() => {
  clearWindow();
});

// ---------------------------------------------------------------------------
// Capability copy: prices coming, areas coming
// ---------------------------------------------------------------------------

describe("Places capability copy", () => {

  it("every row's price claim matches the one capability profile", () => {
    for (const row of placesCityRows()) {
      const profile = getCityCapabilityProfile(row.cityId);
      expect(row.pricesListed).toBe(profile.prices.availability === "available");
      expect(row.pricesAsOf).toBe(profile.prices.asOf);
      if (row.cityId !== "london") {
        expect(row.pricesLine).toBe("Price coverage varies by place.");
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The town fallback
// ---------------------------------------------------------------------------

describe("Places answers a town the city list does not hold", () => {
  const place = (row: Omit<UkPlace, "search">): UkPlace => ({
    ...row,
    search: normaliseUkPlaceQuery(row.name),
  });
  const TOWNS: UkPlace[] = [
    place({ name: "Sheffield", lat: 53.3800941, lng: -1.4789213, kind: "city", context: "S" }),
    place({ name: "Didsbury", lat: 53.4181794, lng: -2.23144, kind: "suburb", context: "M" }),
    place({ name: "Chester", lat: 53.1923027, lng: -2.8882727, kind: "city", context: "CH" }),
    // The index holds two Alresfords, one in Essex and one in Hampshire.
    place({ name: "Alresford", lat: 51.8528593, lng: 0.9966437, kind: "village", context: "CO" }),
    place({ name: "Alresford", lat: 51.080371, lng: -1.1707111, kind: "town", context: "SO" }),
  ];

  it("offers Chester without letting Manchester suppress or precede the town", () => {
    const shown = filterPlacesCityRows(placesCityRows(), "Chester");
    expect(shown).toEqual([]);
    expect(placesShouldSearchTowns(shown.length, "Chester")).toBe(true);
    expect(placesTownResults("Chester", TOWNS)).toEqual([
      expect.objectContaining({
        name: "Chester",
        kind: "uncovered",
        href: "/map?place=Chester&lat=53.1923027&lng=-2.8882727",
      }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// The crawlable city list
// ---------------------------------------------------------------------------

describe("Places is the one indexable city list", () => {
  it("carries the canonical for the city question", async () => {
    const { metadata } = await import("@/app/places/page");

    expect(metadata.alternates?.canonical).toBe(PLACES_PATH);
  });

});
