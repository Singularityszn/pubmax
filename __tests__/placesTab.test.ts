import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { cityLandingRoute } from "@/lib/cityPintLanding";
import { getCityCapabilityProfile } from "@/lib/cityCapabilities";
import {
  PLACES_KICKER,
  PLACES_PATH,
  PLACES_PRICES_COMING_PILL,
  PLACES_PRICES_LISTED_PILL,
  PLACES_SET_CITY_LABEL,
  PLACES_TITLE,
  PLACES_UK_TITLE,
  PLACES_WAITLIST_LABEL,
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
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/components/command/CommandPaletteProvider", () => ({
  useCommandPalette: () => ({ open: () => {} }),
}));

type WindowLike = { localStorage: Storage };

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function installWindow(): void {
  (globalThis as { window?: WindowLike }).window = {
    localStorage: makeMemoryStorage(),
  };
}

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

// ---------------------------------------------------------------------------
// Rendered surface
// ---------------------------------------------------------------------------

describe("Places screen", () => {
  beforeEach(() => {
    installWindow();
  });

  it("renders the kicker above the heading, and one primary action per screen", async () => {
    const { default: PlacesClient } = await import("@/app/places/PlacesClient");

    const list = renderToStaticMarkup(createElement(PlacesClient, { cityId: null }));
    // The Screen primitive paints the kicker, then the heading, then the ONE
    // primary. Order is the assertion, because that order is the contract.
    const kickerAt = list.indexOf(`class="kicker"`);
    const titleAt = list.indexOf("screenTitle");
    const primaryAt = list.indexOf("data-primary-action");
    expect(kickerAt).toBeGreaterThan(-1);
    expect(titleAt).toBeGreaterThan(kickerAt);
    expect(primaryAt).toBeGreaterThan(titleAt);
    expect(list).toContain(PLACES_KICKER);
    expect(list).toContain(PLACES_TITLE);
    // Exactly one painted action per screen, counted the way coreUiAudit does.
    expect(list.match(/data-primary-action/g)?.length).toBe(1);
    // London keeps the first door and the city request sits
    // beside that door. No city search field, no one-row city list, and no
    // other city named. This does not claim that other cities have no prices.
    expect(list).toContain("London first.");
    expect(list).toContain("Price coverage varies by place.");
    expect(list).not.toContain("the one city with listed pint prices");
    expect(list).not.toContain("without prices yet");
    expect(list).toMatch(/href="\/places\?city=london"[^>]*>Open London<\/a>/);
    expect(list).not.toContain("Manchester");
    expect(list).not.toContain(PLACES_PRICES_COMING_PILL);
    expect(list).not.toContain(PLACES_PRICES_LISTED_PILL);
    expect(list).not.toContain("Find a city");
    expect(list).toMatch(/class="screenSecondary"><a[^>]*href="mailto:hello@pubmaxxing.com\?subject=City%20request"/);
    expect(list).toContain(PLACES_WAITLIST_LABEL);
    expect(list).toContain(PLACES_UK_TITLE);
    expect(list).toContain("mailto:hello@pubmaxxing.com?subject=City%20request");

    // A city guide's "Places" crumb lands here, so the list links every guide
    // that exists, under its own heading and without a second painted action.
    const withGuides = renderToStaticMarkup(createElement(PlacesClient, {
      cityId: null,
      cityGuides: [{ href: cityLandingRoute("manchester"), name: "Manchester", pricedPubs: 52 }],
    }));
    expect(withGuides).toMatch(/href="\/places\/manchester"[^>]*>[\s\S]*Manchester[\s\S]*52 pubs with listed pint prices/);
    expect(withGuides.match(/data-primary-action/g)?.length).toBe(1);

    const panel = renderToStaticMarkup(
      createElement(PlacesClient, { cityId: "manchester" as const }),
    );
    expect(panel).toContain(PLACES_SET_CITY_LABEL);
    expect(panel.match(/data-primary-action/g)?.length).toBe(1);
    expect(panel).toContain("Price coverage varies by place.");
    expect(panel).toContain("Where to drink in Manchester");
  });
});
