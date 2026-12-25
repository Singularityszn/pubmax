// A listing checked ten days ago is not a listing for tonight.
//
// Live build, 17 Oct 2026: /tonight printed "2 listings · Checked 7 Oct" over
// two Newcastle vs Aston Villa screenings (Wolfpack, The Wellington) that the
// pubs' own pages had listed on 7 October. The page already had the rule for
// how old a read may be and still say what is on tonight (a day), but only the
// quiet-night stamp asked it. Ordinary listings keep that day limit.
// OpenFootball fixtures and deals retain their own source-age rules.

import { describe, expect, it } from "vitest";

import {
  filterTonightPubSurfaceRows,
  isTonightCheckedRow,
  mergeTonightListingRows,
} from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-10-17T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

// The two rows the live page showed, as the bundled artifact carries them.
const WELLINGTON: WhatsOnRow = {
  placeName: "The Wellington",
  lat: 51.5036385,
  lng: -0.111312,
  venueId: "venue-13b8v6f",
  source: {
    label: "The Wellington website",
    url: "https://www.wellingtonhotelwaterloo.co.uk/live-sport",
  },
  observedAt: "2026-10-07T18:42:14.812Z",
  confidence: "listed",
  id: "own-site-9dae11040019950d3a2bf34b",
  kind: "sport",
  title: "Football: Premier League: Newcastle vs Aston Villa",
  startsAt: "2026-10-17T17:30:00+01:00",
};
const WOLFPACK: WhatsOnRow = {
  placeName: "Wolfpack",
  lat: 51.4813027,
  lng: -0.1981142,
  venueId: "venue-3svb24",
  source: { label: "Wolfpack website", url: "https://wolfpackbars.com/events" },
  observedAt: "2026-10-07T19:23:41.287Z",
  confidence: "listed",
  id: "own-site-1ba480051d3c5f0325dc1145",
  kind: "sport",
  title: "Premier League: Newcastle United vs Aston Villa",
  startsAt: "2026-10-17T17:30:00+01:00",
};

function checkedAgo(row: WhatsOnRow, hours: number): WhatsOnRow {
  return { ...row, observedAt: new Date(NOW - hours * HOUR).toISOString() };
}

describe("Tonight listings follow their source-age policy", () => {
  it("does not present the 7 October fixtures as tonight on 17 October", () => {
    expect(mergeTonightListingRows([WELLINGTON, WOLFPACK], [], NOW)).toEqual([]);
  });

  it("keeps the same fixtures once the pubs' pages were read this morning", () => {
    const fresh = [checkedAgo(WELLINGTON, 6), checkedAgo(WOLFPACK, 6)];
    const listings = mergeTonightListingRows(fresh, [], NOW);
    expect(listings.map((row) => row.id).sort()).toEqual(
      [WELLINGTON.id, WOLFPACK.id].sort(),
    );
  });

  it.each([[24 * HOUR - 1, true], [24 * HOUR, true], [24 * HOUR + 1, false]])(
    "keeps the 24-hour boundary for other non-deal rows at age %i ms",
    (age, eligible) => {
      for (const row of [
        WELLINGTON,
        { ...WELLINGTON, id: "sport-fixture-fd-match-pub", confidence: "derived" as const },
        ...(["quiz", "music", "event"] as const).map((kind) => ({ ...WELLINGTON, kind })),
      ]) {
        const dated = { ...row, observedAt: new Date(NOW - age).toISOString() };
        expect(isTonightCheckedRow(dated, NOW)).toBe(eligible);
        expect(filterTonightPubSurfaceRows([dated], NOW)).toEqual(eligible ? [dated] : []);
      }
    },
  );

  it("fails closed when a row's check cannot be dated", () => {
    expect(isTonightCheckedRow({ ...WELLINGTON, observedAt: "not-a-date" }, NOW)).toBe(false);
  });

  it("also rejects stale fallback events", () => {
    expect(mergeTonightListingRows([], [WELLINGTON], NOW, "ready")).toEqual([]);
  });
});
