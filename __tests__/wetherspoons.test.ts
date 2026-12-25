import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  candidateRowsFromPayload,
  matchVenue,
  parsePubMenuPage,
  type DatasetVenue,
  type WetherspoonsMenuPayload,
} from "@/lib/wetherspoons";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const readFixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

describe("parsePubMenuPage (real fixture)", () => {
  const html = readFixture("wetherspoons-pub-menu-page.html");
  const url = "https://www.jdwetherspoon.com/pub-menus/the-rochester-castle-stoke-newington/";

  it("parses identity from the real first-party page, snapshot-pinned", () => {
    const identity = parsePubMenuPage(html, url);
    // Snapshot the whole identity — if the page's structure drifts (title suffix,
    // canonical tag, PDF link), this fails loudly in CI.
    expect(identity).toMatchInlineSnapshot(`
      {
        "locality": "Stoke Newington",
        "menuDocUrl": "https://www.jdwetherspoon.com/wp-content/uploads/menus/currentmenus/MENU_3.pdf",
        "name": "The Rochester Castle",
        "pageUrl": "https://www.jdwetherspoon.com/pub-menus/the-rochester-castle-stoke-newington/",
      }
    `);
  });

  it("returns null for HTML that is not a menu page", () => {
    expect(parsePubMenuPage("<html><body>nope</body></html>", "https://x.example/")).toBeNull();
  });
});

describe("candidateRowsFromPayload", () => {
  const identity = {
    name: "The Rochester Castle",
    locality: "Stoke Newington",
    pageUrl: "https://www.jdwetherspoon.com/pub-menus/the-rochester-castle-stoke-newington/",
    menuDocUrl: null,
  };

  it("emits a row per priced, mappable item and drops the rest", () => {
    const payload: WetherspoonsMenuPayload = {
      identity,
      items: [
        { name: "Ruddles Best", section: "Cask ale", priceGbp: 2.59 },
        { name: "Pinot Grigio", section: "Wines", priceGbp: 4.1, servingSize: "175ml" },
        { name: "Chicken burger", section: "Burgers", priceGbp: 7.5 }, // unmappable → dropped
        { name: "No price lager", section: "Draught beer", priceGbp: Number.NaN }, // no price → dropped
        { name: "", section: "Gin", priceGbp: 3 }, // no name → dropped
      ],
    };
    const rows = candidateRowsFromPayload(payload);
    expect(rows.map((r) => [r.drinkName, r.category, r.priceGbp])).toEqual([
      ["Ruddles Best", "beer", 2.59],
      ["Pinot Grigio", "wine", 4.1],
    ]);
  });
});

describe("matchVenue against OUR dataset (pure, conservative)", () => {
  const dataset: DatasetVenue[] = [
    { venueKey: "k-furze", name: "The Furze Wren (Wetherspoons)", address: "Broadway Square, Bexleyheath DA6 7DY" },
    { venueKey: "k-rochester", name: "The Rochester Castle", address: "145 High St, Stoke Newington, London N16 0NY" },
    { venueKey: "k-railway", name: "The Railway Bell", address: "13 East Barnet Rd, Barnet EN4 8RR" },
    { venueKey: "k-other-castle", name: "The Rochester Castle", address: "Somewhere else, Manchester M1 1AA" },
  ];

  it("matches by strong name overlap + locality-in-address", () => {
    const m = matchVenue(
      { name: "The Rochester Castle", locality: "Stoke Newington", pageUrl: "u", menuDocUrl: null },
      dataset,
    );
    expect(m?.venueKey).toBe("k-rochester");
  });

  it("drops (null) when locality does not appear in any address", () => {
    const m = matchVenue(
      { name: "The Rochester Castle", locality: "Brighton", pageUrl: "u", menuDocUrl: null },
      dataset,
    );
    expect(m).toBeNull();
  });

  it("refuses ambiguous ties rather than guessing", () => {
    // Two identical-name venues; empty locality relaxes to name-only, so both tie.
    const m = matchVenue(
      { name: "The Rochester Castle", locality: "", pageUrl: "u", menuDocUrl: null },
      dataset,
    );
    expect(m).toBeNull();
  });
});
