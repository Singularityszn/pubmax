// @vitest-environment jsdom

import { createElement, type ComponentProps } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TonightClient from "@/app/tonight/TonightClient";
import { fetchThingsToDo } from "@/lib/citymcp/client";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { __resetWhatsOnLiveTopUp, type LoadWhatsOnResult } from "@/lib/whatsOnStore";

const listingStore = vi.hoisted(() => ({ readAll: vi.fn() }));
vi.mock("@/lib/whatsOnListingStore", () => ({
  whatsOnListingStore: () => listingStore,
}));
vi.mock("@/lib/citymcp/client", () => ({ fetchThingsToDo: vi.fn() }));
vi.mock("@/lib/out/venueMatch.server", () => ({ loadOutVenueMatchIndex: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/NowSegment", () => ({ default: () => null }));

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

  it("opens Offers on the first tap before JavaScript loads and keeps the destination", async () => {
    const renderedAt = Date.parse("2026-12-20T12:30Z");
    const page = async (offers: boolean) => {
      const initial = window.location.href;
      window.history.replaceState(null, "", offers ? "/tonight?view=offers" : "/tonight");
      const host = await streamedHost({ initialListings: { whatsOn, out, renderedAt }, city: "glasgow" });
      window.history.replaceState(null, "", initial);
      return host;
    };
    const home = await page(false);
    const button = Array.from(home.querySelectorAll("button")).find((el) => el.textContent === "Offers")!;
    expect(button.type).toBe("submit");
    const form = button.closest("form")!;
    expect(form.method).toBe("get");
    expect(form.getAttribute("action")).toBe("/tonight#vibes-picks-title");
    const fields = new FormData(form, button);
    expect(fields.get("view")).toBe("offers");
    expect(fields.get("city")).toBe("glasgow");
    const opened = await page(true);
    const cards = opened.querySelectorAll(".pubOfferPub");
    expect(Array.from(cards, (card) => card.textContent)).toEqual([
      "The Scallion · Glasgow", "Fayre Play · Glasgow", "Bar Home · Glasgow",
      "The Maverick · Glasgow", "The James Tassie · Glasgow",
    ]);
    expect(opened.textContent).toContain("Happier Days · starred cocktails from £6.50");
    expect(opened.textContent).toContain("Sunday Pit Stop for two for £36");
    expect(opened.textContent).toContain("Half-price cocktails and shot bundles");
    expect(opened.textContent).toContain("Malt of the week for £4");
    expect(opened.textContent).not.toContain("House spirit and draught mixer for £3.50");
    expect(opened.textContent).not.toContain("Beer and burger for £14");
    expect(opened.querySelector("#pub-offers-title")?.textContent).toBe("Happy hours and deals");
    expect(opened.querySelector('button[value="offers"]')?.getAttribute("aria-pressed")).toBe("true");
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

  it("treats an available empty index as a healthy empty answer", async () => {
    vi.mocked(loadOutVenueMatchIndex).mockResolvedValue(buildOutVenueMatchIndex([]));

    const answer = await loadTodayWhatsOnAnswer(NOW, { pubOnly: true, limit: 60 });

    expect(answer?.rows).toEqual([]);
    expect(answer?.readStatus).toBe("ready");
  });

  it("preserves Today's default without a venue-index dependency", async () => {
    vi.mocked(loadOutVenueMatchIndex).mockRejectedValue(new Error("Index read failed"));

    const answer = await loadTodayWhatsOnAnswer(NOW);

    expect(answer?.rows).toEqual(expect.arrayContaining([independent, nonPub]));
    expect(answer?.readStatus).toBe("ready");
    expect(loadOutVenueMatchIndex).not.toHaveBeenCalled();
  });

});

describe("Tonight's completed server document", () => {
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

  it("acknowledges a pub-matched gig when ticket-platform listings stay outside the primary list", () => {
    const gig = {
      ...independent,
      id: "ticketmaster-lexington",
      kind: "music" as const,
      title: "REALLY GOOD TIME",
      source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/lexington" },
    };
    const html = renderToStaticMarkup(createElement(TonightClient, {
      initialListings: {
        whatsOn: { ...whatsOn, rows: [gig] },
        out: {
          body: { status: "ready", events: [gig], observedAt: { ticketmaster: OBSERVED }, venueMatch: "ready" },
          failed: false,
          pending: false,
        },
        renderedAt: NOW,
      },
    }));

    expect(html).toContain("REALLY GOOD TIME");
    expect(html).not.toContain("1 listing via Ticketmaster");
    expect(html).not.toContain("No confirmed events");
    expect(html).not.toContain("No events listed");
    expect(html).not.toContain("Quiet night");
    expect(html).not.toContain("nothing’s confirmed");
  });

  it("does not publish a loading-picks placeholder in the completed document", () => {
    expect(documentFor(whatsOn)).not.toContain("Loading picks");
  });

  it("contains approved listings and the listing door before browser reads run", () => {
    const html = documentFor(whatsOn);
    expect(html).toContain("Friday pub quiz");
    expect(html).toContain("/tonight/listing/independent-quiz?at=2026-10-16T18%3A00%3A00Z");
    expect(html).toContain("What’s on");
  });

  it("describes an unavailable read instead of claiming an empty city", () => {
    const html = documentFor(null);
    expect(html).toContain("Couldn’t check the listings just now.");
    expect(html).not.toContain("No pub nights listed here yet.");
  });
});
