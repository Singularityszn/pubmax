// A SCANNED MENU IS A MENU, AND IT EARNS NO RULE OF ITS OWN.
//
// The OCR lane reads the documents the text reader answered null on. What comes
// back is a model's transcription, which is weaker evidence than words a page
// stated, so the whole design rests on that transcription going through the SAME
// rules a served page goes through. These cases are the two halves that could
// drift: which hosts the lane is allowed to visit, and what a reading is allowed
// to become.

import { describe, expect, it } from "vitest";

import { readVenueDrinkPrices } from "@/lib/harvest/ukPriceCrawl";
import {
  hostsWithUnreadablePdfs,
  rowsFromReadings,
} from "../scripts/harvest/uk-prices/ocr.mjs";

/** One host's ledger entry, in the shape the crawler writes it. */
const entryWith = (evidence: string) => ({
  outcome: "menu-states-no-price",
  evidence,
  pagesRead: 3,
  pubs: 1,
  checkedAt: "2026-09-04T17:12:42.533Z",
  drops: [],
});

const SCANNED_DRINKS_MENU = `
Drinks

Draught
Camden Hells Lager  pint  £6.40
Guinness  pint  £6.20
Neck Oil  pint  £6.80
Beavertown Gamma Ray  pint  £6.90

Wine by the glass
House Red 175ml  £7.50
Malbec 175ml  £9.00

Cocktails
Negroni  £11.00
Espresso Martini  £11.50
`;

const soloPub = {
  host: "thegunhackney.com",
  origin: "https://www.thegunhackney.com",
  pubs: [
    {
      venueId: "venue-uk-n1",
      osmId: "node/1",
      name: "The Gun",
      postcode: "E3 3NS",
      lat: 51.5,
      lng: -0.02,
      website: "https://www.thegunhackney.com",
    },
  ],
};

const estate = {
  host: "moorwoodhotelcollection.co.uk",
  origin: "https://www.moorwoodhotelcollection.co.uk",
  pubs: [
    { venueId: "venue-uk-n2", osmId: "node/2", name: "White Hart", postcode: null, lat: 0, lng: 0, website: "" },
    { venueId: "venue-uk-n3", osmId: "node/3", name: "Canal Inn", postcode: null, lat: 0, lng: 0, website: "" },
  ],
};

describe("which hosts the OCR lane may visit", () => {
  it("leaves out a host whose PDFs were all read, so the lane cannot widen the crawl", () => {
    const targets = hostsWithUnreadablePdfs({
      hosts: {
        "greeneking.co.uk": entryWith(
          "6 page(s) read, 4 PDF(s) seen (4 read, 0 unreadable), no stated drink price",
        ),
        "sabrainpubs.com": entryWith("1 page(s) read, 0 PDF(s) seen, no stated drink price"),
        "nomenu.co.uk": entryWith("1 page(s) read"),
      },
    });

    expect(targets).toEqual([]);
  });
});

describe("what an OCR reading is allowed to become", () => {
  it("prices a single-pub host from its own scanned drinks list, cheapest per drink", () => {
    const { rows, documents } = rowsFromReadings(
      soloPub,
      [
        {
          url: "https://www.thegunhackney.com/s/TheGun-Menu-August-2026.pdf",
          reading: readVenueDrinkPrices(SCANNED_DRINKS_MENU),
        },
      ],
      "2026-09-04T22:30:00.000Z",
    );

    expect(documents).toEqual([
      { url: "https://www.thegunhackney.com/s/TheGun-Menu-August-2026.pdf", outcome: "priced" },
    ]);
    const beers = rows.filter((row) => row.category === "beer");
    expect(Math.min(...beers.map((row) => row.priceGbp))).toBe(6.2);
    expect(beers.some((row) => row.drinkLabel)).toBe(true);
    // The row says HOW it was read. A figure a model took off a photograph is
    // not a figure a page stated in words, and the file may not hide which.
    expect(rows.every((row) => row.reader === "olmocr")).toBe(true);
    expect(rows.every((row) => row.observedAt === "2026-09-04T22:30:00.000Z")).toBe(true);
    expect(rows.every((row) => row.venueId === "venue-uk-n1")).toBe(true);
  });

  it("refuses an estate scan that names none of its own pubs", () => {
    const { rows, documents } = rowsFromReadings(
      estate,
      [
        {
          url: "https://www.moorwoodhotelcollection.co.uk/assets/group-drinks.pdf",
          reading: readVenueDrinkPrices(SCANNED_DRINKS_MENU),
        },
      ],
      "2026-09-04T22:30:00.000Z",
    );

    expect(rows).toEqual([]);
    expect(documents.at(-1)).toMatchObject({
      outcome: "states-no-price",
      evidence: "no document naming a pub",
    });
  });
});
