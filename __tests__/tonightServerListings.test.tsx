// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TonightClient from "@/app/tonight/TonightClient";
import { fetchThingsToDo } from "@/lib/citymcp/client";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { clearRememberedArea, writeRememberedArea } from "@/lib/nightPatches";
import { loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { clearSurfaceCache, SURFACE_CACHE_RETRY_BACKOFF_MS } from "@/lib/surfaceDataCache";
import { __resetWhatsOnLiveTopUp, loadWhatsOn, type LoadWhatsOnResult } from "@/lib/whatsOnStore";

const listingStore = vi.hoisted(() => ({ readAll: vi.fn() }));
vi.mock("@/lib/whatsOnListingStore", () => ({
  whatsOnListingStore: () => listingStore,
}));
vi.mock("@/lib/citymcp/client", () => ({ fetchThingsToDo: vi.fn() }));
vi.mock("@/lib/out/venueMatch.server", () => ({ loadOutVenueMatchIndex: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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

function documentFor(answer: LoadWhatsOnResult | null) {
  return renderToStaticMarkup(createElement(TonightClient, {
    initialListings: { whatsOn: answer, out, renderedAt: NOW },
    mapSelectableVenueIds: ["venue-quiz"],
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

  it("places the pub's own facts after the lede and before last orders", () => {
    const html = renderToStaticMarkup(createElement(TonightClient, {
      initialListings: { whatsOn, out, renderedAt: NOW },
      operatorFacts: [{ id: "fact", venueId: "venue-quiz", venueName: "The Fixture Arms", kind: "event", title: "Quiz", body: "Tonight", field: null, when: null, onDate: "2026-10-16", publishedAt: OBSERVED }],
    }));
    const host = document.createElement("div");
    host.innerHTML = html;
    const lede = host.querySelector('[data-testid="tonight-lede"]');
    const block = host.querySelector('[data-testid="tonight-from-the-pubs"]');
    const door = host.querySelector(".lastOrdersDoor");
    expect(block).not.toBeNull();
    expect(lede?.contains(block)).toBe(false);
    expect(lede!.compareDocumentPosition(block!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block!.compareDocumentPosition(door!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelectorAll('[data-testid="tonight-from-the-pubs"]')).toHaveLength(1);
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
    expect(documentFor(answer)).toContain('data-picks-state="temporarily_unavailable"');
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

  it.each([
    { label: "expired nearby", nearby: true, ageMs: 10_000, unavailable: true },
    { label: "recent nearby", nearby: true, ageMs: 2_000, unavailable: false },
    { label: "recent citywide", nearby: false, ageMs: 10_000, unavailable: false },
  ])("reports the $label read honestly when Tonight reopens during an outage", async ({ nearby, ageMs, unavailable }) => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let refused = false;
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://pubmaxxing.com");
      if (url.pathname === "/api/out") return Response.json({
        status: "ready", events: [], observedAt: {}, venueMatch: "ready",
      });
      if (url.pathname !== "/api/whats-on") return new Response(null, { status: 404 });
      requests.push(url);
      return refused ? new Response(null, { status: 429 }) : Response.json(whatsOn);
    });
    clearSurfaceCache();
    clearRememberedArea();
    if (nearby) writeRememberedArea({ kind: "patch", id: "central" });
    const container = document.createElement("div");
    document.body.append(container);
    const element = createElement(TonightClient, {
      initialListings: { whatsOn, out, renderedAt: NOW },
      mapSelectableVenueIds: [independent.venueId],
    });
    let root = createRoot(container);
    try {
      await act(async () => { root.render(element); });
      expect(container.textContent).toContain(independent.title);
      expect(requests.some((url) => url.searchParams.get("near") === "51.513,-0.13")).toBe(nearby);
      await act(async () => root.unmount());
      await act(async () => { await vi.advanceTimersByTimeAsync(ageMs); });
      refused = true;
      requests.length = 0;
      root = createRoot(container);
      await act(async () => { root.render(element); });
      await act(async () => { await vi.advanceTimersByTimeAsync(SURFACE_CACHE_RETRY_BACKOFF_MS); });
      const card = container.querySelector('[data-testid="tonight-answer-on"]');
      expect(card?.textContent).toContain(independent.title);
      if (unavailable) {
        expect(card?.textContent).toContain("Tonight's listings are unavailable right now.");
        expect(card?.textContent).toContain("Cached listing");
        expect(requests.some((url) => url.searchParams.get("near") === "51.513,-0.13")).toBe(true);
      } else {
        expect(card?.textContent).not.toContain("Tonight's listings are unavailable right now.");
        expect(card?.textContent).not.toContain("Cached listing");
        expect(requests).toHaveLength(0);
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
      clearRememberedArea();
      clearSurfaceCache();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("selects a nearby quiz beyond the default 60 groups after a patch is chosen", async () => {
    const nearby = {
      ...independent, id: "nearby-quiz", venueId: "nearby-pub",
      title: "Nearby pub quiz", lat: 51.513, lng: -0.13,
      startsAt: "2026-10-16T19:00:00Z",
    };
    const inventory = [
      ...Array.from({ length: 60 }, (_, index) => ({
        ...independent, id: `far-quiz-${index}`, venueId: `far-pub-${index}`,
        title: `Earlier quiz ${index}`, lat: 51.6, lng: -0.3,
      })),
      nearby,
    ];
    const venueMatchIndex = buildOutVenueMatchIndex(inventory.map((row) => ({
      id: row.venueId, name: row.placeName, borough: "Camden", lat: row.lat, lng: row.lng,
    })));
    const requests: URL[] = [];
    const answers: LoadWhatsOnResult[] = [];
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://pubmaxxing.com");
      if (url.pathname === "/api/out") return Response.json(out.body);
      if (url.pathname !== "/api/whats-on") return new Response(null, { status: 404 });
      requests.push(url);
      const [lat, lng] = url.searchParams.get("near")?.split(",").map(Number) ?? [];
      const answer = await loadWhatsOn({
        window: "tonight", limit: Number(url.searchParams.get("limit")),
        pubOnly: url.searchParams.get("pubOnly") === "1", venueMatchIndex,
        ...(lat !== undefined && lng !== undefined ? { near: { lat, lng } } : {}),
      }, { now: NOW, loadBaseline: () => inventory, fetchLive: async () => [] });
      answers.push(answer);
      return Response.json(answer);
    });
    clearSurfaceCache();
    clearRememberedArea();
    const container = document.createElement("div");
    document.body.append(container);
    let root = createRoot(container);
    try {
      await act(async () => { root.render(createElement(TonightClient)); });
      expect(requests.map((url) => url.searchParams.get("near"))).toEqual([null]);
      expect(answers[0]?.rows).toHaveLength(60);
      expect(answers[0]?.rows.some((row) => row.id === nearby.id)).toBe(false);
      expect(container.textContent).toContain("Earlier quiz");
      expect(container.textContent).not.toContain(nearby.title);
      await act(async () => root.unmount());
      writeRememberedArea({ kind: "patch", id: "central" });
      root = createRoot(container);
      await act(async () => { root.render(createElement(TonightClient)); });
      expect(requests.map((url) => url.searchParams.get("near"))).toEqual([null, "51.513,-0.13"]);
      expect(answers[1]?.rows).toHaveLength(60);
      expect(answers[1]?.rows[0]?.id).toBe(nearby.id);
      expect(container.querySelector('[data-testid="tonight-answer-on"]')?.textContent).toContain(nearby.title);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      clearRememberedArea();
      clearSurfaceCache();
      vi.unstubAllGlobals();
    }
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
      mapSelectableVenueIds: ["venue-quiz"],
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
      mapSelectableVenueIds: ["venue-quiz"],
    }));

    expect(html).toContain("1 live music listing below.");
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

  it("contains approved listings before browser reads run", () => {
    const html = documentFor(whatsOn);
    expect(html).toContain("Friday pub quiz");
    expect(html).toContain("The Fixture Arms");
    expect(html).toContain("7:00 pm");
    expect(html).toContain("data-listings-status=\"ready\"");
    expect(html).not.toContain("Loading listings");
  });

  it("describes an unavailable read instead of claiming an empty city", () => {
    const html = documentFor(null);
    expect(html).toContain("data-picks-state=\"temporarily_unavailable\"");
    expect(html).not.toContain("Loading listings");
    expect(html).not.toContain("The city's having a quiet one");
  });

  it.each([
    { case: "keeps an eligible cached quiz", now: NOW, cached: true },
    { case: "drops yesterday's cached quiz", now: NOW + 12 * 60 * 60_000, cached: false },
  ])("$case when both live reads are refused", async ({ now, cached }) => {
    const container = document.createElement("div");
    const initialListings = { whatsOn, out, renderedAt: NOW };
    const element = createElement(TonightClient, { initialListings });
    vi.useFakeTimers({ now });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const refuse = (url: string) => new Response(null, { status: /^\/api\/(out|whats-on)\?/.test(url) ? 429 : 404 });
    vi.stubGlobal("fetch", async (url: string) => refuse(url));
    container.innerHTML = renderToString(element);
    document.body.append(container);
    let root: Root | undefined;
    try {
      await act(async () => { root = hydrateRoot(container, element); });
      await act(async () => { await vi.advanceTimersByTimeAsync(SURFACE_CACHE_RETRY_BACKOFF_MS); });
      const card = container.querySelector('[data-testid="tonight-answer-on"]');
      expect(card?.textContent).toContain("Tonight's listings are unavailable right now.");
      if (cached) {
        expect(card?.textContent).toContain("Cached listing");
        expect(card?.textContent).toContain("Friday pub quiz");
        const retry = Array.from(container.querySelectorAll("button"))
          .find((button) => button.textContent === "Retry listings");
        expect(retry).toBeDefined();
        await act(async () => { retry?.click(); });
        expect(card?.textContent).toContain("Friday pub quiz");
      } else {
        expect(card?.textContent).not.toContain("Friday pub quiz");
      }
      expect(container.textContent).not.toContain("No confirmed listings for tonight yet.");
    } finally {
      await act(async () => root?.unmount());
      container.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("shows a healthy Out quiz after a primary failure with an empty server snapshot", async () => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://pubmaxxing.com");
      if (url.pathname === "/api/out") return Response.json({
        status: "ready", listingsStatus: "ready", venueMatch: "ready",
        events: [independent], observedAt: {},
      });
      return new Response(null, { status: url.pathname === "/api/whats-on" ? 429 : 404 });
    });
    clearSurfaceCache();
    clearRememberedArea();
    const container = document.createElement("div");
    document.body.append(container);
    const element = createElement(TonightClient, {
      initialListings: { whatsOn: { ...whatsOn, rows: [] }, out, renderedAt: NOW },
      mapSelectableVenueIds: [independent.venueId],
    });
    container.innerHTML = renderToString(element);
    let root: Root | undefined;
    try {
      await act(async () => { root = hydrateRoot(container, element); });
      await act(async () => { await vi.advanceTimersByTimeAsync(SURFACE_CACHE_RETRY_BACKOFF_MS); });
      const card = container.querySelector('[data-testid="tonight-answer-on"]');
      expect(card?.textContent).toContain("Tonight's listings are unavailable right now.");
      expect(card?.textContent).toContain(independent.title);
      expect(card?.textContent).not.toContain("Cached listing");
      expect(card?.textContent).not.toContain("No confirmed listings for tonight yet.");
    } finally {
      await act(async () => root?.unmount());
      container.remove();
      clearSurfaceCache();
      clearRememberedArea();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("keeps chain deals and ticket platforms out of the primary listing region", () => {
    const html = documentFor({
      ...whatsOn,
      rows: [
        independent,
        { ...independent, id: "chain", title: "Chain offer", kind: "deal", source: { label: "J D Wetherspoon", url: "https://www.jdwetherspoon.com/" } },
        { ...independent, id: "ticket", title: "Ticket platform show", kind: "event", source: { label: "Ticketmaster", url: "https://ticketmaster.co.uk/" } },
      ],
    });
    const lede = html.split('data-testid="tonight-lede"')[1]?.split('class="tonightWeather"')[0] ?? "";
    expect(lede).toContain("Friday pub quiz");
    expect(lede).not.toContain("Chain offer");
    expect(lede).not.toContain("Ticket platform show");
  });
  it("keeps a held deal's age on the server clock during hydration", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(NOW + 2 * 60 * 60_000);
    try {
      const html = documentFor({ ...whatsOn, rows: [{
        ...independent, kind: "deal", title: "Friday deal",
        observedAt: new Date(NOW - (21 * 24 - 1) * 60 * 60_000).toISOString(),
      }] });
      expect(html).toContain("Listed 2 weeks ago");
      expect(html).not.toContain("Listed 3 weeks ago");
    } finally {
      clock.mockRestore();
    }
  });

  it("hydrates a held deal across an age boundary without changing its date copy", async () => {
    const initialListings = { whatsOn: { ...whatsOn, rows: [{
      ...independent, kind: "deal" as const, title: "Friday deal",
      observedAt: new Date(NOW - (21 * 24 - 1) * 60 * 60_000).toISOString(),
    }] }, out, renderedAt: NOW };
    const element = createElement(TonightClient, { initialListings });
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    const errors: string[] = [];
    const clock = vi.spyOn(Date, "now").mockReturnValue(NOW + 2 * 60 * 60_000);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    let root: Root | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, element, { onRecoverableError: (error) => errors.push(String(error)) });
      });
      expect(container.textContent).toContain("Listed 2 weeks ago");
      expect(container.textContent).not.toContain("Listed 3 weeks ago");
      expect(errors).toEqual([]);
    } finally {
      await act(async () => root?.unmount());
      container.remove();
      clock.mockRestore();
      vi.unstubAllGlobals();
    }
  });

});
