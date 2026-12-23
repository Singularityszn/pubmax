import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  MENU_OWNER_MAX_METRES,
  buildMenuPageOwners,
  menuOwnerVerdict,
  menuPageKey,
  readMenuPageOwners,
  venueKeyPoint,
} from "@/scripts/lib/menuPageOwners.mjs";

const ST_JAMES_MENU = "https://www.greeneking.co.uk/pubs/greater-london/golden-lion-st-james-s/menu";
const DEAN_STREET = { lat: 51.5125, lng: -0.13157 };
const DEAN_STREET_KEY = "golden lion (soho)|51 dean street, w1d 5bh|51.51250|-0.13157";
const KING_STREET = { lat: 51.5063153, lng: -0.1374883 };
const KING_STREET_KEY = `the golden lion|25 king street, sw1y 6qy|${KING_STREET.lat}|${KING_STREET.lng}`;

const owners = buildMenuPageOwners({
  osmPubs: [
    {
      osmId: "node/675803384",
      name: "The Golden Lion",
      ...KING_STREET,
      website: "https://www.greeneking.co.uk/pubs/greater-london/golden-lion-st-james-s",
    },
    { osmId: "way/338696812", name: "Coach and Horses", lat: 51.5099, lng: -0.1449, website: null },
  ],
  placesVenues: [
    {
      venueId: "venue-osm-w338696812",
      websiteUri: {
        value: "https://www.greeneking.co.uk/pubs/greater-london/coach-and-horses?utm_source=g_places",
      },
    },
  ],
});

describe("menu page owners", () => {
  it("keys a page by host and path, without www, query, /menu or a trailing slash", () => {
    expect(menuPageKey(`${ST_JAMES_MENU}/?utm_source=x`)).toBe(
      "greeneking.co.uk/pubs/greater-london/golden-lion-st-james-s",
    );
    expect(menuPageKey("not a url")).toBeNull();
  });

  it("reads the point a venue key carries", () => {
    expect(venueKeyPoint(DEAN_STREET_KEY)).toEqual(DEAN_STREET);
    expect(venueKeyPoint("no point here")).toBeNull();
  });

  it("calls the St James's menu another pub's menu at the Dean Street Golden Lion", () => {
    const verdict = menuOwnerVerdict(ST_JAMES_MENU, DEAN_STREET_KEY, owners);
    expect(verdict).toMatchObject({ verdict: "other-pub", owner: { name: "The Golden Lion", source: "osm" } });
    expect(verdict.verdict !== "owner-unknown" && verdict.metres).toBeGreaterThan(MENU_OWNER_MAX_METRES);
    expect(menuOwnerVerdict(ST_JAMES_MENU, KING_STREET_KEY, owners).verdict).toBe("same-pub");
  });

  it("places a Google Places website by the OSM point of the same pub", () => {
    const menu = "https://www.greeneking.co.uk/pubs/greater-london/coach-and-horses/menu";
    expect(menuOwnerVerdict(menu, "coach and horses|1 great marlborough street|51.51490|-0.13743", owners)).toMatchObject({
      verdict: "other-pub",
      owner: { source: "google-places" },
    });
  });

  it("calls the menu of a pub on the next street another pub's menu when a review separated the two", () => {
    const committed = readMenuPageOwners(process.cwd());
    const greekStreet = "the coach & horses|29 greek st, london w1d 5dh|51.51330|-0.13013";
    const oldCompton = menuOwnerVerdict("https://www.coachandhorsesoldcompton.co.uk/menu", greekStreet, committed);
    expect(oldCompton).toMatchObject({ verdict: "other-pub", owner: { osmId: "way/157771389" } });
    expect(oldCompton.verdict !== "owner-unknown" && oldCompton.metres).toBeLessThan(MENU_OWNER_MAX_METRES);
    expect(menuOwnerVerdict("https://www.coachandhorsessoho.pub/menu", greekStreet, committed)).toMatchObject({
      verdict: "same-pub",
      owner: { osmId: "way/279533213" },
    });
    const oldComptonStreet = "the coach & horses|2 old compton street, london, w1d 4ta|51.51388|-0.12969";
    expect(menuOwnerVerdict("https://www.coachandhorsessoho.pub/menu", oldComptonStreet, committed).verdict).toBe("other-pub");
    expect(menuOwnerVerdict("https://www.coachandhorsesoldcompton.co.uk/menu", oldComptonStreet, committed).verdict).toBe("same-pub");
  });

  it("says nothing about a page no pub states as its own", () => {
    expect(menuOwnerVerdict("https://example.org/menu", DEAN_STREET_KEY, owners)).toEqual({ verdict: "owner-unknown" });
    expect(menuOwnerVerdict(ST_JAMES_MENU, null, owners)).toEqual({ verdict: "owner-unknown" });
  });

  it("holds no published drink price row on a pub the menu does not belong to", () => {
    const committed = readMenuPageOwners(process.cwd());
    const { updates } = JSON.parse(
      readFileSync("public/data/drink_price_updates/latest.json", "utf8"),
    ) as { updates: Array<{ venueKey: string; source?: { url?: string } }> };
    const wrongPub = updates.filter(
      (row) => menuOwnerVerdict(row.source?.url, row.venueKey, committed).verdict === "other-pub",
    );
    expect(wrongPub.map((row) => `${row.venueKey} <- ${row.source?.url}`)).toEqual([]);
  });
});
