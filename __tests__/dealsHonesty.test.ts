// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import DealsTonightLane from "@/components/discovery/DealsTonightLane";
import {
  dealEndsCaption,
  dealProximityAnchor,
  dealsEndingSoon,
  liveDeals,
  orderDeals,
} from "@/lib/dealsHonesty";
import { getNightArea } from "@/lib/nightAreas";
import { londonServiceDayBounds, type WhatsOnRow } from "@/lib/whatsOn";

// A fixed evening inside the London service window, so every caption and every
// window test reads the same night rather than whatever hour the suite runs at.
const NOW = Date.parse("2026-08-06T19:00:00+01:00");
const HOUR = 60 * 60 * 1000;

function deal(overrides: Partial<WhatsOnRow> & { id: string }): WhatsOnRow {
  return {
    placeName: "The Coronet",
    kind: "deal",
    startsAt: new Date(NOW - 6 * HOUR).toISOString(),
    endsAt: new Date(NOW + 4 * HOUR).toISOString(),
    title: "Curry Club",
    source: { label: "J D Wetherspoon", url: "https://www.jdwetherspoon.com/food-drink/" },
    observedAt: new Date(NOW - HOUR).toISOString(),
    confidence: "listed",
    ...overrides,
  };
}

// Clapham's published centre, and a point a few streets off it.
const CLAPHAM = getNightArea("clapham")!.centre;
const NEAR_CLAPHAM = { lat: CLAPHAM.lat + 0.0007, lng: CLAPHAM.lng - 0.0009 };

/** A point roughly `km` north of `from`. 1 degree of latitude is about 111km. */
function north(from: { lat: number; lng: number }, km: number) {
  return { lat: from.lat + km / 111, lng: from.lng };
}

describe("deal order", () => {
  it("puts the nearer ring first, then the one closing soonest inside a ring", () => {
    const anchor = dealProximityAnchor(NEAR_CLAPHAM);
    // Two deals in the anchor's own ring, one of them closing later, plus one
    // several rings out that closes before either.
    const nearLate = deal({
      id: "near-late",
      ...north(CLAPHAM, 0.2),
      endsAt: new Date(NOW + 5 * HOUR).toISOString(),
    });
    const nearSoon = deal({
      id: "near-soon",
      ...north(CLAPHAM, 0.4),
      endsAt: new Date(NOW + 1 * HOUR).toISOString(),
    });
    const farSoonest = deal({
      id: "far-soonest",
      ...north(CLAPHAM, 6),
      endsAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
    });

    expect(orderDeals([nearLate, farSoonest, nearSoon], anchor).map((r) => r.id)).toEqual([
      "near-soon",
      "near-late",
      "far-soonest",
    ]);
  });
});

describe("ends caption", () => {
  it("never invents a closing time from the kind's grace", () => {
    // Deal grace is 0, so a deal with no endsAt has no window to print. Proving
    // it against a row whose start has already passed keeps the two apart.
    const row = deal({ id: "point", startsAt: new Date(NOW - HOUR).toISOString() });
    delete row.endsAt;
    expect(dealEndsCaption(row, NOW)).toBeNull();
  });

  it("says nothing for a bare clock that belongs to another night", () => {
    const { end } = londonServiceDayBounds(NOW);
    const tomorrowEvening = new Date(Date.parse(end) + 18 * HOUR).toISOString();
    expect(dealEndsCaption(deal({ id: "other-night", endsAt: tomorrowEvening }), NOW)).toBeNull();
  });
});

describe("live deals and ending soon", () => {
  it("drops a closed deal, because deal grace is zero", () => {
    const closed = deal({ id: "closed", endsAt: new Date(NOW - 1).toISOString() });
    const open = deal({ id: "open" });
    expect(liveDeals([closed, open], NOW).map((r) => r.id)).toEqual(["open"]);
  });

  it("counts an offer from its exact opening until its closing time", () => {
    const offer = deal({
      id: "fake-happy-hour",
      startsAt: new Date(NOW).toISOString(),
      endsAt: new Date(NOW + HOUR).toISOString(),
    });
    expect(dealsEndingSoon([offer], NOW - 1)).toEqual([]);
    expect(dealsEndingSoon([offer], NOW)).toEqual([offer]);
    expect(dealsEndingSoon([offer], NOW + HOUR)).toEqual([]);
    expect(dealsEndingSoon([{ ...offer, startsAt: undefined }], NOW)).toEqual([]);
  });
});

describe("deal surfaces claim only what a row can prove", () => {
  // A saving claim on a deal surface is refused by ESLint
  // (deal-honesty/no-saving-claim, lib/dealHonestyLint.mjs).

  it("asks for tonight's deals with no viewer position, whatever the host knows", async () => {
    const requested: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }));
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(DealsTonightLane, { anchor: dealProximityAnchor(NEAR_CLAPHAM), now: NOW }));
      });
      expect(requested).toEqual(["/api/whats-on?kind=deal&window=tonight&limit=8"]);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
