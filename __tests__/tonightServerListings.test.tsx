// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TonightClient from "@/app/tonight/TonightClient";
import VibesWalks from "@/app/tonight/VibesWalks";
import { pubPlacePhotos } from "@/components/listing/placePhotoRules";
import { AuthContext, useAuth, type AuthContextValue } from "@/components/auth/authContext";
import { fetchThingsToDo } from "@/lib/citymcp/client";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { __resetStableValueCache } from "@/lib/stableValueCache.server";
import { loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { __resetWhatsOnLiveTopUp, type LoadWhatsOnResult } from "@/lib/whatsOnStore";

const listingStore = vi.hoisted(() => ({ readAll: vi.fn() }));
vi.mock("@/lib/whatsOnListingStore", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/whatsOnListingStore")>(),
  whatsOnListingStore: () => listingStore,
}));
vi.mock("@/lib/citymcp/client", () => ({ fetchThingsToDo: vi.fn() }));
vi.mock("@/lib/out/venueMatch.server", () => ({ loadOutVenueMatchIndex: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

const NOW = Date.parse("2026-10-16T17:00:00Z");
const OBSERVED = "2026-10-16T09:00:00Z";
const independent = {
  id: "independent-quiz",
  venueId: "venue-quiz",
  placeName: "The Fixture Arms",
  kind: "quiz" as const,
  startsAt: "2026-10-16T18:00:00Z",
  endsAt: "2026-10-16T21:00:00Z",
  title: "Friday pub quiz",
  source: { label: "The Fixture Arms", url: "https://example.com/quiz" },
  observedAt: OBSERVED,
  confidence: "listed" as const,
};
const whatsOn: LoadWhatsOnResult = {
  rows: [independent],
  readStatus: "ready",
  servedAt: new Date(NOW).toISOString(),
  revalidation: { status: "measured" },
  sourceObservedAt: OBSERVED,
  sourceFreshnessKind: "provider-observed",
  kindObservedAt: { quiz: OBSERVED },
  localityBasis: "london-default",
  asOf: OBSERVED,
};
const out = {
  body: { status: "not-configured" as const, events: [], observedAt: {}, reason: "No listings available." },
  failed: false,
  pending: false,
};

/** The whole document, with the offers their own chunk brings. */
async function streamedHost(props: ComponentProps<typeof TonightClient>) {
  const stream = await renderToReadableStream(createElement(TonightClient, props));
  await stream.allReady;
  const host = document.createElement("div");
  host.innerHTML = await new Response(stream).text();
  return host;
}

function documentFor(answer: LoadWhatsOnResult | null) {
  return renderToStaticMarkup(createElement(TonightClient, {
    initialListings: { whatsOn: answer, out, renderedAt: NOW },
  }));
}

describe("Tonight's server listing composition", () => {
  const nonPub = {
    ...independent,
    id: "theatre-quiz",
    venueId: "venue-theatre",
    placeName: "Fixture Theatre",
    title: "Theatre quiz",
  };

  beforeEach(() => {
    __resetWhatsOnLiveTopUp();
    __resetStableValueCache();
    vi.mocked(loadOutVenueMatchIndex).mockReset().mockResolvedValue(buildOutVenueMatchIndex([
      { id: "venue-quiz", name: independent.placeName, borough: "Camden", lat: 51.5, lng: -0.1 },
    ]));
    listingStore.readAll.mockReset().mockResolvedValue({
      rows: [nonPub, independent], generatedAt: OBSERVED,
    });
    vi.mocked(fetchThingsToDo).mockReset().mockResolvedValue({
      window: "tonight", asOf: OBSERVED, opportunities: [],
    });
  });

  afterEach(() => {
    __resetWhatsOnLiveTopUp();
    vi.restoreAllMocks();
  });

  it("starts a Plan on each chosen future night and leaves today and past dates to the planner", () => {
    const initial = window.location.href;
    try {
      for (let date = 15; date <= 23; date++) {
        const day = `2026-10-${date}`;
        window.history.replaceState(null, "", `/tonight?day=${day}`);
        const host = document.createElement("div");
        host.innerHTML = documentFor(whatsOn);
        const link = host.querySelector<HTMLAnchorElement>(".vibesPlanCard")!;
        expect(new URL(link.href).searchParams.get("start")).toBe(date > 16 ? `${day}T18:00` : null);
      }
    } finally {
      window.history.replaceState(null, "", initial);
    }
  });

  it("keeps the visit in an Offers link and never substitutes another night or area", async () => {
    const initial = window.location.href;
    async function open(query: string) {
      window.history.replaceState(null, "", "/tonight?view=offers&" + query);
      const host = await streamedHost({ initialListings: { whatsOn, out, renderedAt: Date.parse("2026-12-17T13:57Z") } });
      return host.querySelector(".pubOffers")!;
    }
    try {
      const overnight = await open("offerArea=Nottingham&offerDay=2026-12-19&offerTime=00:30");
      expect(overnight.querySelector(".pubOfferTime")?.textContent).toBe("Fri 18 Dec 11:00 to Sat 19 Dec 01:00");
      expect((await open("offerArea=Nottingham&offerDay=2026-12-19&offerTime=01:00")).textContent).not.toContain("Faradays");
      const visit = await open("offerArea=Peckham&offerDay=2026-12-17&offerTime=18:00");
      const whiteHorse = visit.querySelectorAll('a[href*="sel=venue-uk-w71299826"]');
      expect(whiteHorse).toHaveLength(1);
      expect(whiteHorse[0]?.closest("li")?.querySelector(".pubOfferTitle")?.textContent).toBe("£5 Negronis");
      const greyhound = Array.from(visit.querySelectorAll('a[href*="sel=venue-uk-w291700402"]'));
      expect(greyhound).toHaveLength(2);
      expect(new Set(greyhound.map((link) => link.getAttribute("href"))).size).toBe(2);
      const later = await open("offerArea=Peckham&offerDay=2026-12-17&offerTime=19:00");
      expect(later.textContent).not.toContain("£4 pints until 7pm");
      expect(later.textContent).toContain("£6 margaritas");
      for (const invalid of ["offerDay=2026-12-16", "offerArea=Nowhere", "offerTime=25:00"]) {
        const result = await open(invalid);
        expect(result.querySelector(".pubOfferPub")).toBeNull();
        expect(result.querySelector('[role="status"]')?.textContent).toMatch(/choose/i);
      }
    } finally {
      window.history.replaceState(null, "", initial);
    }
  });

  it("server-renders an eligible pub quiz and excludes a non-pub before the limit", async () => {
    const answer = await loadTodayWhatsOnAnswer(NOW, { pubOnly: true, limit: 1 });

    expect(answer?.rows.map((row) => row.id)).toEqual(["independent-quiz"]);
    expect(answer?.readStatus).toBe("ready");
    expect(answer?.kindObservedAt.quiz).toBe("2026-10-16T09:00:00.000Z");
    expect(loadOutVenueMatchIndex).toHaveBeenCalledWith("london");
    const html = documentFor(answer);
    expect(html).toContain("Friday pub quiz");
    expect(html).not.toContain("Theatre quiz");
  });

  it("shows a credited pub photo only for the right venue, even with two identical names", () => {
    const listing = (venueId: string) => {
      const host = document.createElement("div");
      const rows = [{ ...independent, venueId, placeName: "The Blackfriar" }];
      host.innerHTML = renderToStaticMarkup(createElement(TonightClient, {
        pubPhotos: pubPlacePhotos(), initialListings: { whatsOn: { ...whatsOn, rows }, out, renderedAt: NOW },
      }));
      return host.querySelector(".vibesPickRow")!;
    };
    const pub = listing("venue-eltcmh");
    expect(pub.querySelector('.vibesCover [data-photo-key="landing:the-black-friar"] img')).not.toBeNull();
    expect(pub.querySelector(".placePhotoCredit")?.textContent).toContain("CC BY 2.0");
    expect(pub.querySelector(".placePhotoCredit")?.closest("a")).toBeNull();
    const other = listing("venue-quiz");
    expect(other.querySelector(".vibesCover img")).toBeNull();
    expect(other.querySelector(".vibesCover svg")?.textContent).toBe("");
  });

  it("matches live pub rows through the same index and excludes live non-pub rows", async () => {
    listingStore.readAll.mockResolvedValue({ rows: [], generatedAt: OBSERVED });
    vi.mocked(fetchThingsToDo).mockResolvedValue({
      window: "tonight", asOf: OBSERVED,
      opportunities: [independent.placeName, "Fixture Theatre"].map((name) => ({
        title: `${name} live music`, kind: "gig", startsAt: independent.startsAt,
        place: { name, location: { lat: 51.5, lng: -0.1 } }, source: independent.source,
      })),
    });

    const answer = await loadTodayWhatsOnAnswer(NOW, { pubOnly: true, limit: 60 });

    expect(answer?.rows).toEqual([expect.objectContaining({
      title: "The Fixture Arms live music", venueId: "venue-quiz",
    })]);
  });

  it.each(["missing", "failed"])("reports a %s index as unavailable rather than empty", async (state) => {
    if (state === "missing") vi.mocked(loadOutVenueMatchIndex).mockResolvedValue(null);
    else vi.mocked(loadOutVenueMatchIndex).mockRejectedValue(new Error("Index read failed"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const answer = await loadTodayWhatsOnAnswer(NOW, { pubOnly: true, limit: 60 });

    expect(answer).toBeNull();
    expect(listingStore.readAll).not.toHaveBeenCalled();
    expect(fetchThingsToDo).not.toHaveBeenCalled();
    expect(documentFor(answer)).not.toContain("No pub nights listed here yet.");
  });
});

describe("Tonight's completed server document", () => {
  it("keeps the walk after the public listings while a saved place waits for personal nights", () => {
    const walk = {
      id: "strand", tab: "A walk", name: "The Strand stroll", area: "Covent Garden", walkMinutes: 6,
      stops: [{ id: "venue-walk-one", name: "The Walk Arms", drink: null, priceGbp: 5.2, imageUrl: "https://example.com/walk-arms.jpg" }],
    };
    let defaults!: AuthContextValue;
    renderToStaticMarkup(createElement(function ReadDefaults() { defaults = useAuth(); return null; }));
    const layoutFor = (providerAuthState: AuthContextValue["providerAuthState"], props: ComponentProps<typeof TonightClient> = {}) => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(createElement(AuthContext.Provider, { value: { ...defaults, providerAuthState } },
        createElement(TonightClient, { initialListings: { whatsOn, out, renderedAt: NOW }, walks: [walk], ...props })));
      return host.querySelector(".vibesLayout")!;
    };

    const layout = layoutFor("unresolved");
    expect(layout.querySelector("section")).toBe(layout.querySelector(".vibesPicks"));
    expect(layout.querySelectorAll("[data-primary-action]")).toHaveLength(1);
    expect(layout.querySelector("[data-primary-action]")?.textContent).toContain("Plan a night");
    expect(layout.querySelector("#vibes-more[hidden] a")?.getAttribute("href")).toBe("/tonight?import=1");
    expect(layout.querySelector(".vibesWalkWords h3")?.textContent).toBe("The Strand stroll");
    const picture = layout.querySelector(".vibesWalkPoster img");
    expect(picture?.getAttribute("src")).toContain(encodeURIComponent("https://example.com/walk-arms.jpg"));
    // A saved city can hide the London walk before hydration. Do not preload its hidden photo.
    expect(picture?.getAttribute("loading")).toBe("lazy");
    for (const state of ["unresolved", "authenticated", "signed-out"] as const) {
      const pending = layoutFor(state, { opening: createElement("script", { "data-vibes-hold": "nights" }) });
      expect(pending.querySelector(".vibesNights .vibesWalks")).toBeNull();
      expect(pending.querySelector(".vibesPicks ~ section.vibesWalks .vibesWalkPoster")).not.toBeNull();
      if (state === "signed-out") expect(pending.querySelector(".vibesNights")).toBeNull();
      else if (state === "authenticated") expect(pending.querySelector(".vibesNights:not([data-opening]) .vibesNightsHold")).not.toBeNull();
      else expect(pending.querySelector(".vibesNights[data-opening] + .vibesPicks")).not.toBeNull();
    }
    expect(layout.textContent).not.toMatch(/sign in/i);
    expect(layout.querySelector('[role="tablist"]')).toBeNull();
    expect(layoutFor("signed-out").textContent).toContain("Sign in to see your nights.");
    for (const past of [true, false]) {
      const full = layoutFor("signed-out", { full: true, past });
      expect(full.querySelector(".vibesNights .vibesSignIn")?.textContent).toBe("Sign in to see your nights.");
      expect(full.querySelectorAll(".vibesSignIn")).toHaveLength(1);
    }
    // A place with its own start has no walk, in the server document as in the settled page.
    expect(layoutFor("unresolved", { city: "manchester" }).querySelector(".vibesWalkPoster")).toBeNull();
  });

  it("keeps focus on the walk link when the listings refresh", async () => {
    const walks = [{
      id: "strand", tab: "A walk", name: "The Strand stroll", area: "Covent Garden", walkMinutes: 6,
      stops: [{ id: "venue-walk-one", name: "The Walk Arms", drink: null, priceGbp: 5.2, imageUrl: null }],
    }];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(VibesWalks, { walks })));
    const held = host.querySelector<HTMLAnchorElement>(".vibesWalkActions a")!;
    held.focus();

    await act(async () => root.render(createElement(VibesWalks, { walks: [...walks] })));

    expect(host.querySelectorAll("a[href*='mode=build'], a[href='/plan']")).toHaveLength(1);
    expect(document.activeElement).toBe(held);
    expect(held.isConnected).toBe(true);
    await act(async () => root.unmount());
    host.remove();
  });

  it("credits only the football-data.org fixture among the lane rows", () => {
    const render = (id: string, label: string, url: string) => renderToStaticMarkup(createElement(TonightClient, {
      initialListings: {
        whatsOn: { ...whatsOn, rows: [independent, {
          ...independent, id, kind: "sport" as const, title: `Fixture ${id}`, source: { label, url }, confidence: "derived" as const,
        }] },
        out, renderedAt: NOW,
      },
    }));
    const footballData = render("sport-fixture-fd-1", "football-data.org", "https://www.football-data.org/");
    const openFootball = render("sport-fixture-of-1", "OpenFootball", "https://github.com/openfootball/football.json");

    expect(footballData).toContain("Fixture sport-fixture-fd-1");
    expect(footballData.match(/Football data provided by the Football-Data\.org API/g)).toHaveLength(1);
    expect(openFootball).toContain("Fixture sport-fixture-of-1");
    expect(openFootball).not.toContain("Football data provided");
    expect(openFootball).not.toContain("OpenFootball");
    for (const html of [footballData, openFootball]) expect(html).not.toContain("via The Fixture Arms");
  });
});
