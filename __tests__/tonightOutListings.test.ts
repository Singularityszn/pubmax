import { describe, expect, it } from "vitest";

import { mergeTonightListingRows } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-09-01T00:00:00.000Z");
const NOW_ISO = new Date(NOW).toISOString();
const TONIGHT_START = new Date(NOW + 60 * 60_000).toISOString();

function row(partial: Partial<WhatsOnRow> & Pick<WhatsOnRow, "id" | "title">): WhatsOnRow {
  return {
    placeName: "Soho Theatre",
    kind: "event",
    startsAt: TONIGHT_START,
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: NOW_ISO,
    confidence: "listed",
    ...partial,
  };
}

describe("Tonight listings", () => {
  it("keeps separate branches with the same deal and excludes a finished deal", () => {
    const offer = row({ id: "deal-jdw-1", kind: "deal", title: "Curry club", venueId: "venue-jdw-1" });
    const second = { ...offer, id: "deal-jdw-2", venueId: "venue-jdw-2" };
    const expired = { ...offer, id: "deal-jdw-3", venueId: "venue-jdw-3",
      startsAt: new Date(NOW - 3_600_000).toISOString(), endsAt: new Date(NOW - 1).toISOString() };
    expect(mergeTonightListingRows([offer, second, expired], [], NOW)).toEqual([offer, second]);
  });
});
