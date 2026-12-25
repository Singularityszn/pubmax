import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import VenueGettingHomeTab from "@/components/map/inspector/VenueGettingHomeTab";
import {
  SAFE_NIGHT_GETTING_HOME_SCOPE,
  SafeNightStrip,
  writeSafeNightDismissed,
} from "@/components/night/SafeNightStrip";
import type { Venue } from "@/lib/venues";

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

function installWindow(session = makeMemoryStorage()): Storage {
  const w = globalThis as { window?: unknown };
  w.window = {
    sessionStorage: session,
    localStorage: makeMemoryStorage(),
    location: { origin: "http://localhost:3000" },
    navigator: {},
  };
  return session;
}

function clearWindow(): void {
  delete (globalThis as { window?: unknown }).window;
}

function venue(kind: Venue["kind"] = "pub"): Venue {
  return {
    id: "venue-safe-night",
    name: "The Fixture Arms",
    address: "1 Test Street",
    latitude: 51.512,
    longitude: -0.104,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    kind,
  };
}

beforeEach(() => {
  clearWindow();
});

afterEach(() => {
  clearWindow();
});

describe("SafeNightStrip Getting Home mount", () => {
  it("uses honest getting-home copy outside London without claiming live trains", () => {
    const html = renderToStaticMarkup(
      createElement(SafeNightStrip, {
        venue: {
          id: "venue-mcr-1lwo5lo",
          name: "The Northern Fixture",
          latitude: 53.48,
          longitude: -2.24,
        },
        cityId: "manchester",
      }),
    );

    expect(html).toContain("Getting-home times for this pin sit above.");
    expect(html).not.toContain("Live trains");
    expect(html).not.toContain("TfL");
    expect(html).not.toContain("tfl.gov.uk");
  });
});

describe("VenueGettingHomeTab Safe Night", () => {
  it("honours a Getting Home dismiss across remounts", async () => {
    installWindow();
    writeSafeNightDismissed(SAFE_NIGHT_GETTING_HOME_SCOPE);

    const stream = await renderToReadableStream(
      createElement(VenueGettingHomeTab, {
        venue: venue("pub"),
        openRequest: true,
        cityId: "london",
        onDecision: () => {},
      }),
    );
    await stream.allReady;
    const document = new JSDOM(await new Response(stream).text()).window.document;

    expect(document.querySelector('[aria-label="Look after each other"]')).toBeNull();
    expect(document.body.textContent).toContain("Checking live trains");
    expect(document.body.textContent).toContain("Buses nearby");
  });
});
