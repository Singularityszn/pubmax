// Event prices pay for tickets. They must never appear as drink prices.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const tonightRows: WhatsOnRow[] = [];
const ACTIVE_STARTS_AT = "2099-08-16T19:00:00.000Z";
const ACTIVE_ENDS_AT = "2099-08-16T22:00:00.000Z";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/map/useWhatsOnTonight", () => ({
  useWhatsOnTonight: () => ({
    rows: tonightRows,
    asOf: "2026-08-16T09:00:00.000Z",
    sourceObservedAt: "2026-08-16T09:00:00.000Z",
    sourceFreshnessKind: "listed",
    kindObservedAt: {},
    status: "ready",
    retry: () => {},
  }),
}));
vi.mock("@/components/out/useOutListings", () => ({
  useOutListings: () => ({ body: null, failed: false, pending: false, retry: () => {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import TonightClient from "@/app/tonight/TonightClient";
import { stopEventChips } from "@/lib/planWhatsOn";
import { toTonightPickDto } from "@/lib/todayBrief";
import { laneCardsFromRows } from "@/lib/whatsOnBadges";
import { whatsOnBarePriceGbp, type WhatsOnRow } from "@/lib/whatsOn";
import { buildWhatsOnAnswer } from "@/lib/concierge/whatsOn";

function row(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "row-1",
    venueId: "venue-1",
    placeName: "The Ticketed Arms",
    lat: 51.5,
    lng: -0.1,
    kind: "event",
    startsAt: ACTIVE_STARTS_AT,
    title: "A Night at the Playhouse",
    priceGbp: 23.5,
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-16T09:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

const dealRow = () =>
  row({
    id: "row-deal",
    kind: "deal",
    title: "Two for one burgers",
    endsAt: ACTIVE_ENDS_AT,
    source: { label: "The Test Arms", url: "https://thetestarms.example/deal" },
    // The page renders against the real clock, and a deal read over 30 days ago is not served.
    observedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  });

describe("whatsOnBarePriceGbp", () => {
  it("refuses an event ticket price and keeps every other kind's figure", () => {
    expect(whatsOnBarePriceGbp(row())).toBeNull();
    expect(whatsOnBarePriceGbp(dealRow())).toBe(23.5);
    expect(whatsOnBarePriceGbp(row({ kind: "quiz" }))).toBe(23.5);
    expect(whatsOnBarePriceGbp(row({ kind: "deal", priceGbp: undefined }))).toBeNull();
  });
});

describe("the lanes that project a What's-On row", () => {
  it("keeps the ticket price off the map lane card", () => {
    const cards = laneCardsFromRows([row(), dealRow()]);
    const event = cards.find((card) => card.kind === "event");
    const deal = cards.find((card) => card.kind === "deal");
    expect(event).toBeDefined();
    expect(event?.priceGbp).toBeUndefined();
    expect(deal?.priceGbp).toBe(23.5);
  });

  it("keeps the ticket price off the Today pick", () => {
    expect(toTonightPickDto(row()).priceGbp).toBeNull();
    expect(toTonightPickDto(dealRow()).priceGbp).toBe(23.5);
  });

  it("keeps the ticket price out of the Pub Pal listing answer", () => {
    const answer = buildWhatsOnAnswer({}, [row(), dealRow()]);
    const listings = answer.listings;
    expect(listings.length).toBeGreaterThan(0);
    for (const listing of listings) {
      if (listing.kind === "event") expect(listing.priceGbp).toBeUndefined();
    }
    expect(JSON.stringify(listings.filter((l) => l.kind === "event"))).not.toContain("23.5");
  });
});

describe("the plan stop chip", () => {
  it("picks the earliest quiz regardless of row order, even when a start is missing", () => {
    const early = row({ kind: "quiz", id: "early", startsAt: "2027-02-03T19:00:00Z" });
    const late = row({ kind: "quiz", id: "late", startsAt: "2027-02-03T21:00:00Z" });
    const untimed = row({ kind: "quiz", id: "unknown", listedWindow: "tonight", startsAt: undefined, endsAt: "2027-02-03T23:00:00Z" });
    const tie = { ...early, id: "second" };
    for (const rows of [[late, untimed, early], [untimed, late, early], [tie, early], [early, tie]]) {
      const chip = stopEventChips(rows, ["venue-1"], "2027-02-03T18:30:00Z", Date.UTC(2027, 1, 3, 17)).get("venue-1");
      expect(chip?.rowId).toBe("early");
    }
  });

  it("labels an event stop without its ticket price, and a deal stop with its figure", () => {
    const planStart = ACTIVE_STARTS_AT;
    const now = Date.parse("2099-08-16T18:00:00.000Z");
    const eventChip = stopEventChips([row()], ["venue-1"], planStart, now).get("venue-1");
    expect(eventChip).toBeDefined();
    expect(eventChip?.kind).toBe("event");
    expect(eventChip?.label).not.toContain("£");
    const dealChip = stopEventChips([dealRow()], ["venue-1"], planStart, now).get("venue-1");
    expect(dealChip?.label).toContain("£23.50");
  });
});

describe("the Tonight page renders no bare ticket price", () => {
  function renderTonight(rows: WhatsOnRow[]) {
    tonightRows.length = 0;
    tonightRows.push(...rows);
    return renderToStaticMarkup(
      createElement(TonightClient),
    );
  }

  it("prints neither a meal nor a ticket figure as the pub pint price", () => {
    // Tonight shows no later night, so the deal starts on the real clock too.
    const withDeal = renderTonight([{ ...dealRow(), startsAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() }]);
    expect(withDeal).toContain("Two for one burgers");
    expect(withDeal).not.toContain("£23.50");

    const withEvent = renderTonight([row()]);
    // Event rows are ticket-only listings. The primary Tonight spine excludes
    // them, so the page cannot print their ticket price or title as a pub lead.
    expect(withEvent).not.toContain("A Night at the Playhouse");
    expect(withEvent).not.toContain("£23.50");
    expect(withEvent).not.toContain("tonightRowPrice");
  });
});
