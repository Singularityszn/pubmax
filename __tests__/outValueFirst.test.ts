// @vitest-environment jsdom

// Out leads with the night, not with an apology about it.
//
// UI audit, 2026-09-01, production, 390x844. Three findings on one page:
//
//  1. The page led with "57 more listings tonight are at places we don't list
//     yet", its source credit and a way onward, ALL above the single listing it
//     did have. The word "more" was answering nothing at that point.
//  2. "Also picked this week" answered "Picks need a fresh check." - our own
//     maintenance, shown to a drinker.
//  3. The PUBMAXX venue badge drew the Crossing X in one ink colour at 18px,
//     one line under a Ticketmaster credit, where it reads as another
//     company's logo rather than ours.
//
// Live walk B4, 2026-09-07, carried the first finding to its end: the count was
// not merely above the listings, it was INSTEAD of them, because the surface
// rendered only rows it had matched to a pub. The fences below now hold the
// law that replaced it - every sourced listing is a row, the pub answer is a
// footnote on that row, and the page's primary is a product action, never a
// listing.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

import { OutListingsRead } from "@/app/tonight/TonightLaterListings";
import { useOutListings } from "@/components/out/useOutListings";
import type { OutResponse } from "@/lib/out/types";
import type { OutDayWindow } from "@/lib/outListings";

import { MARK_COLORS } from "@/components/brand/PubmaxxMark";
import { OutListingPubPair } from "@/components/out/OutListingPubPair";
import { OUT_LISTING_VENUE_BADGE_LABEL } from "@/lib/outDesktopGrouping";
import {
  EDITORIAL_DEGRADED_EMPTY_LINE,
  EDITORIAL_EMPTY_LINE,
  EDITORIAL_STALE_LINE,
} from "@/lib/editorial";
import type { WhatsOnRow } from "@/lib/whatsOn";

vi.mock("@/components/out/useOutListings", () => ({ useOutListings: vi.fn() }));

const matchedRow: WhatsOnRow = {
  id: "mark-render",
  kind: "event",
  title: "Comedy",
  venueId: "venue-mark",
  placeName: "The Comedy Store",
  source: { label: "Ticketmaster", url: "https://example.com/event/mark" },
  observedAt: "2026-08-14T12:00:00.000Z",
  confidence: "listed",
};

function renderedPubPair(): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    createElement(OutListingPubPair, { row: matchedRow }),
  );
  return host;
}

const unmatchedRow: WhatsOnRow = {
  ...matchedRow,
  id: "unmatched-music",
  title: "Live music",
  venueId: undefined,
  placeName: "The Unlisted Room",
};

function renderedListings(
  day: OutDayWindow,
  overrides: Partial<OutResponse> = {},
): HTMLElement {
  const body: OutResponse = {
    status: "degraded",
    listingsStatus: "degraded",
    venueMatch: "unavailable",
    events: [unmatchedRow, matchedRow],
    openPlans: [],
    attribution: [],
    observedAt: {},
    providers: [],
    ...overrides,
  };
  vi.mocked(useOutListings).mockReturnValue({
    body, pending: false, failed: false, retry: vi.fn(),
  });
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(OutListingsRead, { day }));
  return host;
}

describe.each(["tonight", "tomorrow", "weekend"] as const)("%s listing hierarchy", (day) => {
  it("renders the match notice after the listings, inside their section", () => {
    const host = renderedListings(day);
    const listings = host.querySelector(".outListings");
    const surface = listings?.querySelector('[data-testid="out-listing-surface"]');
    const notice = listings?.querySelector('[data-testid="out-venue-match-notice"]');
    expect(surface).toBeTruthy();
    expect(notice).toBeTruthy();
    expect(surface!.compareDocumentPosition(notice!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(surface!.contains(notice!)).toBe(false);
    expect(surface!.querySelectorAll('[data-testid="out-listing-row"]')).toHaveLength(2);
  });

  it("keeps the read status above real listing rows", () => {
    const host = renderedListings(day);
    const status = [...host.querySelectorAll(".outStatus")].find(
      (node) => node.textContent === "Some listings could not be checked.",
    );
    const firstRow = host.querySelector('[data-testid="out-listing-row"]');
    expect(status).toBeTruthy();
    expect(firstRow).toBeTruthy();
    expect(status!.compareDocumentPosition(firstRow!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows all listings with their pub answers, with confirmed pubs first", () => {
    const host = renderedListings(day, {
      status: "ready", listingsStatus: "ready", venueMatch: "ready",
    });
    const rows = [...host.querySelectorAll('[data-testid="out-listing-row"]')];
    expect(rows.map((row) => row.querySelector("h4")?.textContent)).toEqual([
      "Comedy", "Live music",
    ]);
    expect(rows[0]?.querySelector(".outListingPubPair a")?.getAttribute("href"))
      .toBe("/map?sel=venue-mark");
    expect(rows[1]?.querySelector(".outListingPubPair")?.textContent)
      .toBe("We haven’t linked this place to a pub on our map.");
    expect(host.textContent).not.toContain("are at places we don't list yet");
    expect(host.textContent).not.toContain("No listings for this day yet.");
  });
});

describe("an empty rail speaks to a drinker", () => {
  it("says what the reader gets, never what we need to do", () => {
    for (const line of [
      EDITORIAL_STALE_LINE,
      EDITORIAL_EMPTY_LINE,
      EDITORIAL_DEGRADED_EMPTY_LINE,
    ]) {
      expect(line, line).not.toMatch(/needs? a fresh|refresh|snapshot|stale|poll/i);
    }
  });

  it("keeps the three states distinguishable", () => {
    const lines = [
      EDITORIAL_STALE_LINE,
      EDITORIAL_EMPTY_LINE,
      EDITORIAL_DEGRADED_EMPTY_LINE,
    ];
    expect(new Set(lines).size).toBe(3);
    // A withheld snapshot may not claim the week is empty: it did not look.
    expect(EDITORIAL_STALE_LINE).not.toBe(EDITORIAL_EMPTY_LINE);
  });
});

describe("the venue badge wears our own mark", () => {
  it("renders coral arms and a bright ember in the venue badge", () => {
    const host = renderedPubPair();
    const mark = host.querySelector("svg.pubmaxxMark");
    expect(mark).not.toBeNull();
    const fills = mark
      ? [...mark.querySelectorAll("polygon, circle")].map((shape) =>
          shape.getAttribute("fill"),
        )
      : [];

    expect(fills.filter((fill) => fill === MARK_COLORS.coral)).toHaveLength(3);
    expect(fills).toContain(MARK_COLORS.bright);
    expect(fills).not.toContain("currentColor");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
  });

  it("still names the venue in words, so the mark is not the only claim", () => {
    // Asserted against the OWNING constant rather than a retyped string. A
    // guard that spells the label itself is a second copy of the thing it is
    // guarding: rename the label and this test keeps passing against words no
    // reader sees any more.
    expect(
      renderedPubPair().querySelector(".outListingPubPairLabel")?.textContent,
    ).toBe(OUT_LISTING_VENUE_BADGE_LABEL);
  });
});
