// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { useOutListings } from "@/components/out/useOutListings";
import { useWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import TonightClient from "@/app/tonight/TonightClient";
import { initialTonightOutAnswer } from "@/app/tonight/initialOutAnswer";
import type { OutResponse } from "@/lib/out/types";
import type { TonightOutAnswer } from "@/lib/tonightOutListings";
import type { LoadWhatsOnResult } from "@/lib/whatsOnStore";
import type { WhatsOnRow } from "@/lib/whatsOn";

vi.mock("@/components/out/useOutListings", () => ({ useOutListings: vi.fn() }));
vi.mock("@/components/map/useWhatsOnTonight", () => ({ useWhatsOnTonight: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/socialAccountState.server", () => ({ readSocialAccountState: async () => "ready" }));
vi.mock("@/lib/venuePriceIndex", () => ({ getPricedVenues: async () => [] }));
vi.mock("@/lib/mapEagerVenueIndex.server", () => ({
  loadMapSelectableVenueIds: async () => new Set(["venue-pub"]),
}));
vi.mock("@/lib/spoonsValue.server", () => ({
  readSpoonsValue: async () => ({ byVenueId: new Map() }),
}));
vi.mock("@/lib/wetherspoonsMatch.server", () => ({
  matchedWetherspoonsVenueIds: async () => new Set(),
}));
vi.mock("@/lib/todayListings.server", () => ({
  loadTodayOutAnswer: vi.fn(),
  loadTodayWhatsOnAnswer: vi.fn(),
}));

const NOW = Date.parse("2026-10-22T17:00:00Z");
const OBSERVED = "2026-10-22T09:00:00Z";
const STALE_OBSERVED = "2026-10-20T09:00:00Z";
const pub: WhatsOnRow = {
  id: "pub-music",
  venueId: "venue-pub",
  placeName: "The Fixture Arms",
  kind: "music",
  startsAt: "2026-10-22T18:00:00Z",
  endsAt: "2026-10-22T21:00:00Z",
  title: "Thursday live music",
  source: { label: "Skiddle", url: "https://www.skiddle.com/whats-on/" },
  observedAt: OBSERVED,
  confidence: "listed",
};
const unmatched: WhatsOnRow = {
  ...pub, id: "theatre", venueId: undefined, placeName: "Fixture Theatre", title: "Theatre show",
};
const expired: WhatsOnRow = {
  ...pub, id: "expired", endsAt: "2026-10-22T16:00:00Z",
};
const stale: WhatsOnRow = {
  ...pub, id: "stale", observedAt: STALE_OBSERVED,
};
const body: OutResponse = {
  status: "degraded",
  listingsStatus: "ready",
  events: [unmatched, pub, expired, stale, { ...unmatched, id: "arena", title: "Arena show" }],
  observedAt: { skiddle: OBSERVED },
  venueMatch: "ready",
  providers: [{ name: "skiddle", configured: true, rows: 5, status: "ready" }],
  attribution: [],
  reason: "Open plans could not be checked.",
  openPlansStatus: "ready",
  openPlans: [{
    crewId: "crew-1", title: "Fixture pub night", startTime: "2026-10-22T19:00:00Z",
    stopVenueId: "venue-pub", stopVenueName: "The Fixture Arms", hostHandle: "fixture",
    memberCount: 2, meetingPoint: { kind: "venue", name: "The Fixture Arms", lat: 51.5, lng: -0.1 },
  }],
};
const answer: TonightOutAnswer = { body, failed: false, pending: false };
const whatsOn: LoadWhatsOnResult = {
  rows: [{ ...pub, id: "quiz", kind: "quiz", title: "Thursday pub quiz" }],
  readStatus: "ready",
  servedAt: new Date(NOW).toISOString(),
  revalidation: { status: "measured" },
  sourceObservedAt: OBSERVED,
  sourceFreshnessKind: "provider-observed",
  kindObservedAt: { quiz: OBSERVED },
  localityBasis: "london-default",
  asOf: OBSERVED,
};

function documentFor(out: TonightOutAnswer, listings: LoadWhatsOnResult | null) {
  return renderToStaticMarkup(createElement(TonightClient, { initialListings: { whatsOn: listings, out, renderedAt: NOW } }));
}

describe("Vibes serialized listings", () => {
  it("server-renders a prepared listing while the live read is pending", () => {
    vi.mocked(useOutListings).mockReturnValue({ body: null, failed: false, pending: true, retry: vi.fn() });
    vi.mocked(useWhatsOnTonight).mockReturnValue({ rows: [], summary: new Map(), status: "idle", asOf: null,
      sourceObservedAt: null, sourceFreshnessKind: "unknown", kindObservedAt: {}, retry: vi.fn() });
    const html = renderToStaticMarkup(createElement(TonightClient, { initialListings: { whatsOn, out: answer, renderedAt: NOW } }));
    expect(html).toContain("Thursday pub quiz");
    expect(html).toContain("What’s on");
    expect(html).not.toContain("No pub nights listed here yet.");
    expect(html).not.toContain("Theatre show");
  });

  it("links the newest observation of one show and keeps a different show at the same time", () => {
    vi.mocked(useOutListings).mockReturnValue({ body: null, failed: false, pending: true, retry: vi.fn() });
    vi.mocked(useWhatsOnTonight).mockReturnValue({ rows: [], summary: new Map(), status: "idle", asOf: null,
      sourceObservedAt: null, sourceFreshnessKind: "unknown", kindObservedAt: {}, retry: vi.fn() });
    const earlier = { ...pub, id: "older", sourceId: "spine" };
    const newer = { ...pub, id: "newer", sourceId: "out", observedAt: "2026-10-22T11:00:00Z" };
    const other = { ...pub, id: "other", title: "Another room", sourceId: "other" };
    for (const [first, second] of [[earlier, newer], [newer, earlier]] as const) {
      const html = documentFor({ ...answer, body: { ...body, events: [second] } }, { ...whatsOn, rows: [first, other] });
      expect(html).toContain("/tonight/listing/newer?");
      expect(html).not.toContain("/tonight/listing/older?");
      expect(html).toContain("Another room");
    }
  });

  it("keeps eligible pub events and only one row for the unmatched-listings notice", () => {
    const initial = initialTonightOutAnswer(answer, NOW);

    expect(initial.body?.events.map((row) => row.id)).toEqual(["theatre", "pub-music"]);
    expect(initial).toEqual({
      ...answer, body: { ...body, events: [unmatched, pub] },
    });
    expect(answer.body?.events).toHaveLength(5);
  });

  it.each([
    { state: "ready", listings: whatsOn },
    { state: "empty", listings: { ...whatsOn, rows: [] } },
    { state: "failed", listings: null },
  ])(
    "preserves the rendered listings and notices for a $state read",
    ({ listings }) => {
      const before = documentFor(answer, listings);
      const after = documentFor(initialTonightOutAnswer(answer, NOW), listings);

      expect(after).toBe(before);
    },
  );

  it.each([
    { body: null, failed: true, pending: false },
    { body: null, failed: false, pending: true },
    { ...answer, body: { ...body, events: [], listingsStatus: "not-configured" as const } },
  ])("preserves unavailable and empty answers", (input) => {
    const initial = initialTonightOutAnswer(input, NOW);
    expect(initial.body).toEqual(input.body);
    expect(initial.failed).toBe(input.failed);
    expect(initial.pending).toBe(input.pending);
  });
});
