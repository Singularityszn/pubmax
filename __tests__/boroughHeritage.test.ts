import { describe, expect, it } from "vitest";

import type { HistoricPub } from "@/lib/historic";
import {
  boroughHeritageForSlug,
} from "@/lib/boroughHeritage";

// Minimal factory - only the fields the rollup reads.
function pub(over: Partial<HistoricPub>): HistoricPub {
  return {
    venueId: "venue-x",
    name: "A Pub",
    slug: "a-pub",
    borough: null,
    lat: null,
    lng: null,
    hook: "A cited sentence.",
    facts: [],
    era: null,
    listed: null,
    sourced: true,
    ...over,
  };
}

// Two boroughs plus a borough-less record. Southwark: a dated 1520 pub, an
// undated listed pub, an undated ungraded pub. Camden: two dated pubs
// (year vs century) and one undated. "City of London" exercises the slug that
// isn't a straight de-kebab of the display name.

describe("boroughHeritageForSlug — notable ordering", () => {
  it("orders dated-first (earliest), then listed (I→II*→II), then the rest", () => {
    const pubs: HistoricPub[] = [
      pub({ name: "Rest B", slug: "rest-b", borough: "X", era: null, listed: null }),
      pub({ name: "Listed II", slug: "listed-ii", borough: "X", era: null, listed: "II" }),
      pub({ name: "Dated Late", slug: "dated-late", borough: "X", era: "1800", listed: null }),
      pub({ name: "Listed One", slug: "listed-one", borough: "X", era: null, listed: "I" }),
      pub({ name: "Dated Early", slug: "dated-early", borough: "X", era: "1500", listed: "II" }),
      pub({ name: "Rest A", slug: "rest-a", borough: "X", era: null, listed: null }),
      pub({ name: "Listed II Star", slug: "listed-ii-star", borough: "X", era: null, listed: "II*" }),
    ];
    const out = boroughHeritageForSlug("x", pubs)!;
    expect(out.notable.map((p) => p.slug)).toEqual([
      "dated-early", // era 1500
      "dated-late", // era 1800
      "listed-one", // Grade I
      "listed-ii-star", // Grade II*
      "listed-ii", // Grade II
      "rest-a", // undated, ungraded — name tiebreak A before B
    ]);
  });
});
