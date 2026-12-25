import { describe, expect, it } from "vitest";

import {
  buildSportFixtureRows,
  londonWallClockToIso,
  SPORT_FIXTURES,
} from "../scripts/whatson/sportFixtures.mjs";
import { defined } from "@/__tests__/helpers/defined";

const ARKLES = {
  id: "sport-attr-gk-arkles",
  venueId: "venue-17ivo1z",
  placeName: "Arkles",
  lat: 53.4303544,
  lng: -2.9574746,
  kind: "sport",
  title: "Shows live sport",
  detail: "Greene King lists this pub as a live-sport venue.",
  source: { label: "Greene King", url: "https://www.greeneking.co.uk/pubs/merseyside/arkles" },
  observedAt: "2026-07-11T21:26:43.108Z",
  confidence: "listed",
};

// No coordinates, no venueId — mirrors a Greene King record whose lat/lng were
// never resolved (gkVenueIdFromRecord returns null in that case).
const PROSPECT_NO_COORDS = {
  id: "sport-attr-gk-prospect-of-whitby",
  placeName: "Prospect of Whitby",
  kind: "sport",
  title: "Shows live sport",
  source: { label: "Greene King", url: "https://www.greeneking.co.uk/pubs/greater-london/prospect-of-whitby" },
  observedAt: "2026-07-11T21:26:43.108Z",
  confidence: "listed",
};

describe("londonWallClockToIso", () => {
  it("resolves a BST (summer, +01:00) wall-clock kickoff", () => {
    // 20:00 London on 14 Jul 2026 (BST) = 19:00Z.
    expect(londonWallClockToIso("2026-07-14", "20:00")).toBe("2026-07-14T20:00:00+01:00");
    expect(new Date(londonWallClockToIso("2026-07-14", "20:00")!).toISOString()).toBe(
      "2026-07-14T19:00:00.000Z",
    );
  });

  it("resolves a GMT (winter, +00:00) wall-clock kickoff — DST correctness", () => {
    // 15:00 London on 28 Dec 2026 (GMT, no DST) = 15:00Z.
    expect(londonWallClockToIso("2026-12-28", "15:00")).toBe("2026-12-28T15:00:00+00:00");
    expect(new Date(londonWallClockToIso("2026-12-28", "15:00")!).toISOString()).toBe(
      "2026-12-28T15:00:00.000Z",
    );
  });
});

describe("buildSportFixtureRows", () => {
  const observedAt = "2026-07-12T00:00:00.000Z";

  it("emits the B1 row contract shape with confidence:'derived' and dual provenance", () => {
    const rows = buildSportFixtureRows({
      attributeRows: [ARKLES],
      fixtures: [defined(SPORT_FIXTURES[0])],
      observedAt,
    });
    expect(rows).toHaveLength(1);
    const row = defined(rows[0]);
    expect(row).toMatchObject({
      id: "sport-fixture-wc2026-final-esp-arg-arkles",
      placeName: "Arkles",
      venueId: "venue-17ivo1z",
      lat: 53.4303544,
      lng: -2.9574746,
      kind: "sport",
      startsAt: "2026-07-19T20:00:00+01:00",
      title: "Spain v Argentina - FIFA World Cup Final",
      source: { label: "Greene King", url: ARKLES.source.url },
      observedAt,
      confidence: "derived",
    });
    // Both provenances honestly present: the venue-specific screening source
    // (structured `source`) AND the fixture's own source — BOTH the label
    // AND the URL — named in prose.
    expect(row.detail).toContain("Greene King-listed");
    expect(row.detail).toContain("not confirmed by the venue");
    expect(row.detail).toContain(defined(SPORT_FIXTURES[0]).source.label);
    expect(row.detail).toContain(defined(SPORT_FIXTURES[0]).source.url);
  });

  it("omits venueId/lat/lng when the attribute row lacks coordinates (never invented)", () => {
    const rows = buildSportFixtureRows({
      attributeRows: [PROSPECT_NO_COORDS],
      fixtures: [defined(SPORT_FIXTURES[0])],
      observedAt,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("venueId");
    expect(rows[0]).not.toHaveProperty("lat");
    expect(rows[0]).not.toHaveProperty("lng");
  });

  it("drops a fixture whose own source URL isn't a real absolute http(s) URL", () => {
    const badFixture = { ...defined(SPORT_FIXTURES[0]), source: { label: "bad", url: "not-a-url" } };
    const rows = buildSportFixtureRows({ attributeRows: [ARKLES], fixtures: [badFixture], observedAt });
    expect(rows).toHaveLength(0);
  });
});
