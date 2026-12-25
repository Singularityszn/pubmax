import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildSportAttributeRows,
  greeneKingLondonVenueRecords,
  parseGreeneKingSportsFlag,
} from "../scripts/whatson/greeneKingSportParser.mjs";
import { defined } from "@/__tests__/helpers/defined";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "fixtures", "whats_on", name), "utf8");

// Real trimmed excerpts fetched 2026-07-11 (see the comment atop each file).
const YES = fixture("greene-king-sport-yes.html"); // Arkles, sports:true
const NO = fixture("greene-king-sport-no.html"); // Turf Tavern, sports:false

// Real menu.json identities (data/greene_king/raw/*.menu.json).
const ARKLES = {
  name: "Arkles",
  menuUrl: "https://www.greeneking.co.uk/pubs/merseyside/arkles/menu",
  address: "Liverpool",
  lat: 53.4303544,
  lng: -2.9574746,
};
const PROSPECT = {
  name: "Prospect of Whitby",
  menuUrl: "https://www.greeneking.co.uk/pubs/greater-london/prospect-of-whitby/menu",
  address: "London",
  lat: null,
  lng: null,
};

describe("parseGreeneKingSportsFlag", () => {
  it("reads the first-party true/false flag from a real pub page", () => {
    expect(parseGreeneKingSportsFlag(YES)).toBe(true);
    expect(parseGreeneKingSportsFlag(NO)).toBe(false);
  });

  it("returns null when the flag is absent instead of guessing", () => {
    expect(parseGreeneKingSportsFlag("<html></html>")).toBeNull();
    expect(parseGreeneKingSportsFlag("")).toBeNull();
  });
});

describe("buildSportAttributeRows", () => {
  const observedAt = "2026-07-11T00:00:00.000Z";

  it("emits rows only for pubs flagged true and counts the rest", () => {
    const venues = [
      { record: ARKLES, showsSport: parseGreeneKingSportsFlag(YES) },
      {
        record: {
          ...ARKLES,
          name: "Turf Tavern",
          menuUrl: "https://www.greeneking.co.uk/pubs/oxfordshire/turf-tavern/menu",
        },
        showsSport: parseGreeneKingSportsFlag(NO),
      },
      { record: PROSPECT, showsSport: null },
    ];
    const { rows, counts } = buildSportAttributeRows({ venues, observedAt });
    expect(counts).toEqual({ pubsChecked: 3, showsLiveSport: 1, noLiveSport: 1, undetermined: 1 });
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).id).toBe("sport-attr-gk-arkles");
  });
});

describe("greeneKingLondonVenueRecords", () => {
  const pint = (over: Record<string, unknown>) => ({
    pub_name: "Masons Arms",
    address: "51 Upper Berkeley Street, W1H 7QW",
    latitude: 51.5157,
    longitude: -0.1614,
    website: "https://www.greeneking.co.uk/pubs/greater-london/masons-arms",
    ...over,
  });

  it("qualifies a slug two regions share so every attribute id stays unique", () => {
    const [london] = greeneKingLondonVenueRecords([pint({})]);
    const devon = { ...london, menuUrl: "https://www.greeneking.co.uk/pubs/devon/masons-arms/menu", lat: 50.7, lng: -3.5 };
    const { rows } = buildSportAttributeRows({
      venues: [
        { record: defined(london), showsSport: true },
        { record: devon, showsSport: true },
        { record: ARKLES, showsSport: true },
      ],
      observedAt: "2026-09-25T00:00:00.000Z",
    });
    expect(rows.map((row) => row.id)).toEqual([
      "sport-attr-gk-arkles",
      "sport-attr-gk-devon-masons-arms",
      "sport-attr-gk-greater-london-masons-arms",
    ]);
  });
});
