import { describe, expect, it } from "vitest";

import {
  evaluateMatch,
  hasPubMarker,
  haversineMeters,
  STRONG_MATCH_M,
  CONTAIN_MATCH_M,
} from "../scripts/lib/heritageMatch.mjs";

// A listed point sitting exactly on the pub, unless overridden.
const at = (name: string, grade: string, over: Record<string, unknown> = {}) => ({
  listEntry: 1000,
  name,
  grade,
  listDate: 0,
  lat: 51.5072,
  lng: -0.0511,
  ...over,
});
const PUB = { name: "The Prospect of Whitby", lat: 51.5071, lng: -0.0511 };

describe("evaluateMatch — exact tier", () => {
  it("matches identical core names within the strong gate", () => {
    const r = evaluateMatch(PUB, at("PROSPECT OF WHITBY PUBLIC HOUSE", "II"));
    expect(r.matched).toBe(true);
    expect(r.tier).toBe("exact");
  });

  it("rejects an identical name beyond the strong distance gate", () => {
    // ~200 m north of the pub — past STRONG_MATCH_M.
    const far = at("PROSPECT OF WHITBY PUBLIC HOUSE", "II", { lat: 51.5090, lng: -0.0511 });
    expect(haversineMeters(PUB.lat, PUB.lng, far.lat, far.lng)).toBeGreaterThan(STRONG_MATCH_M);
    expect(evaluateMatch(PUB, far).matched).toBe(false);
  });
});

describe("evaluateMatch — contained tier + guards", () => {
  // Two-token pub: the contained tier deliberately ignores single-token pub
  // names (too collision-prone), so the guard needs a >=2-token core.
  const pub = { name: "The Old Windmill", lat: 51.5, lng: -0.1 };

  it("rejects the contained tier past its tighter gate", () => {
    // ~80 m away — inside the strong gate but past CONTAIN_MATCH_M.
    const listing = at("THE OLD WINDMILL PUBLIC HOUSE AND RESTAURANT", "II", { lat: 51.50072, lng: -0.1 });
    expect(haversineMeters(pub.lat, pub.lng, listing.lat, listing.lng)).toBeGreaterThan(CONTAIN_MATCH_M);
    expect(evaluateMatch(pub, listing).matched).toBe(false);
  });

  it("rejects a subset match with no pub marker (a monument, not the pub)", () => {
    // "The High Cross" pub vs the "Tottenham High Cross" monument — real
    // false-positive this guard prevents.
    const highCross = { name: "The High Cross", lat: 51.6, lng: -0.07 };
    const monument = at("TOTTENHAM HIGH CROSS", "II", { lat: 51.6, lng: -0.07 });
    expect(hasPubMarker("TOTTENHAM HIGH CROSS")).toBe(false);
    expect(evaluateMatch(highCross, monument).matched).toBe(false);
  });
});

describe("evaluateMatch — structure denylist", () => {
  it("rejects the stables/gateway of a same-named pub", () => {
    const pub = { name: "The Duke of Hamilton", lat: 51.55, lng: -0.18 };
    const stables = at(
      "STABLES IN REAR YARD OF THE DUKE OF HAMILTON PUBLIC HOUSE (PUBLIC HOUSE NOT INCLUDED)",
      "II",
      { lat: 51.55, lng: -0.18 },
    );
    expect(evaluateMatch(pub, stables).matched).toBe(false);
  });

  it("rejects a landmark that shares the pub's name, and an object placed by the pub", () => {
    const monument = { name: "Monument (Whitechapel)", lat: 51.5101, lng: -0.08629 };
    expect(evaluateMatch(monument, at("THE MONUMENT", "I", { lat: 51.51014, lng: -0.08595 })).matched).toBe(false);
    const post = at("POST ON PAVEMENT IN FRONT OF PRINCE ARTHUR PUBLIC HOUSE", "II");
    expect(evaluateMatch({ ...PUB, name: "Prince Arthur" }, post).matched).toBe(false);
  });
});
