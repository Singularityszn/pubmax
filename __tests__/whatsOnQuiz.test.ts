import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildQuestionOneRows,
  isGreaterLondonPostcode,
  isWeeklyCadence,
  nextWeeklyOccurrence,
  parseQuestionOneNextPage,
  parseQuestionOneVenuesApi,
  parseQuestionOneVenuesPage,
} from "../scripts/whatson/quizParsers.mjs";
import { buildVenueResolverIndex } from "../scripts/whatson/resolveVenueId.mjs";
import { defined } from "@/__tests__/helpers/defined";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "fixtures", "whats_on", name), "utf8");

// Real excerpts fetched 2026-07-11 (see the comment at the top of each file).
const LISTING = fixture("question-one-venues-page.html");

describe("parseQuestionOneVenuesPage", () => {

  it("follows rel=next only on the page's own host", () => {
    const page = "https://questionone.com/venues/";
    const offHost = '<link rel="next" href="https://evil.example/venues/page/2/" />';
    const downgraded = '<link rel="next" href="http://questionone.com/venues/page/2/" />';
    const relative = '<link rel="next" href="/venues/page/2/" />';
    expect(parseQuestionOneNextPage(offHost, page)).toBeNull();
    expect(parseQuestionOneNextPage(offHost)).toBeNull();
    expect(parseQuestionOneNextPage(downgraded, page)).toBeNull();
    expect(parseQuestionOneNextPage(relative, page)).toBe("https://questionone.com/venues/page/2/");
  });
});

describe("Greater London filter", () => {

  it("uses the curated outward-code table for boundary areas", () => {
    expect(isGreaterLondonPostcode("TW1 3AB")).toBe(true); // Twickenham (LB Richmond)
    expect(isGreaterLondonPostcode("HA9 0WS")).toBe(true); // Wembley (LB Brent)
    expect(isGreaterLondonPostcode("RM14 1AB")).toBe(true); // Upminster (LB Havering)
    expect(isGreaterLondonPostcode("IG10 4BE")).toBe(false); // Loughton = Essex
    expect(isGreaterLondonPostcode("KT19 8AG")).toBe(false); // Epsom = Surrey
    expect(isGreaterLondonPostcode("WD17 1AA")).toBe(false); // Watford = Herts
    expect(isGreaterLondonPostcode("CB24 9LG")).toBe(false); // Histon = Cambs
  });
});

describe("nextWeeklyOccurrence (Europe/London)", () => {

  it("rolls to next week when the slot already passed today", () => {
    // 2026-07-14 is a Tuesday; observing at 20:00 London (19:00Z) is after 19:30.
    expect(nextWeeklyOccurrence("Tuesday", "19:30", "2026-07-14T19:00:00Z"))
      .toBe("2026-07-21T19:30:00+01:00");
    // ...but observing at 19:00 London still hits the same evening.
    expect(nextWeeklyOccurrence("Tuesday", "19:30", "2026-07-14T17:00:00Z"))
      .toBe("2026-07-14T19:30:00+01:00");
  });

  it("is DST-aware: GMT offset after the October clock change", () => {
    // Clocks fall back Sunday 2026-10-25; a quiz that evening is +00:00.
    expect(nextWeeklyOccurrence("Sunday", "19:30", "2026-10-24T12:00:00Z"))
      .toBe("2026-10-25T19:30:00+00:00");
    expect(nextWeeklyOccurrence("Sunday", "19:30", "2026-10-25T20:00:00Z"))
      .toBe("2026-11-01T19:30:00+00:00");
  });
});

describe("cadence + title helpers", () => {
  it("treats monthly / every-other listings as non-weekly", () => {
    expect(isWeeklyCadence("PUB QUIZ – Royal Oak, Twickenham – Every Thursday")).toBe(true);
    expect(isWeeklyCadence("PUB QUIZ – The Britannia, Poole – Every Other Sunday")).toBe(false);
    expect(isWeeklyCadence("PUB QUIZ – Unity Place, Milton Keynes – Monthly")).toBe(false);
    expect(isWeeklyCadence("PUB QUIZ – Beaconsfield Tap – First Wednesday of the Month")).toBe(false);
  });
});

describe("buildQuestionOneRows", () => {
  const observedAt = "2026-07-11T20:30:00.000Z";

  it("omits priceGbp when the venue page lists no fee", () => {
    const cards = parseQuestionOneVenuesPage(LISTING);
    const { rows } = buildQuestionOneRows({ cards, detailsByUrl: new Map(), observedAt });
    const twickenham = rows.find((r) => r.placeName.includes("Twickenham"));
    expect(twickenham).toBeDefined();
    expect(twickenham).not.toHaveProperty("priceGbp");
    expect(twickenham?.detail).toContain("Weekly pub quiz — every Thursday 19:30");
  });

  it("every emitted row carries source + observedAt provenance", () => {
    const cards = parseQuestionOneVenuesPage(LISTING);
    const { rows } = buildQuestionOneRows({ cards, detailsByUrl: new Map(), observedAt });
    for (const row of rows) {
      expect(row.source.label).toBe("Question One");
      expect(row.source.url).toMatch(/^https:\/\/questionone\.com\/venues\//);
      expect(row.observedAt).toBe(observedAt);
      expect(row.confidence).toBe("listed");
      expect(new Date(row.startsAt).getTime()).toBeGreaterThan(new Date(observedAt).getTime());
    }
  });
});

// Seven real records from https://questionone.com/wp-json/wp/v2/venues, read
// 28 Oct 2026 with the reader's own `_fields` (link, title, acf.dates,
// acf.price, acf.location). The directory lists Sydney and Melbourne too.
const DIRECTORY = JSON.parse(fixture("question-one-venues-api.json")) as unknown[];

describe("parseQuestionOneVenuesApi", () => {
  it("reads one card per weekly slot, and the fee, postcode and map point as the detail", () => {
    const { cards, detailsByUrl } = parseQuestionOneVenuesApi(DIRECTORY);
    expect(cards).toHaveLength(7);
    expect(cards[0]).toEqual({
      url: "https://questionone.com/venues/sporting-page-sundays-7-30pm/",
      title: "Sporting Page, Chelsea",
      day: "Sunday",
      time: "19:30",
    });
    expect(detailsByUrl.get(defined(cards[0]).url)).toEqual({
      day: null,
      time: null,
      feeGbp: 2,
      feeRaw: "£2",
      freeEntry: false,
      address: "The Sporting Page, Camera Place, London, UK",
      postcode: "SW10 0BH",
      lat: 51.4846455,
      lng: -0.1794144,
      name: "The Sporting Page",
    });
  });

  it("states no fee for a bare number, free entry for Free, and nothing for a missing location", () => {
    const { cards, detailsByUrl } = parseQuestionOneVenuesApi(DIRECTORY);
    const byTitle = (part: string) => detailsByUrl.get(defined(cards.find((c) => c.title.includes(part))).url);
    expect(byTitle("Royal Oak")).toMatchObject({ feeGbp: null, feeRaw: null, freeEntry: false });
    expect(byTitle("The Boot")).toMatchObject({ feeGbp: null, feeRaw: "FREE", freeEntry: true });
    expect(byTitle("Hare and Billet")).toMatchObject({ feeGbp: 1, postcode: "SE3 0RB" });
    expect(byTitle("Tower Bridge Arms")).toMatchObject({ address: null, postcode: null, lat: null, lng: null });
  });
});

describe("buildQuestionOneRows from the directory JSON", () => {
  // Wednesday 28 Oct 2026, 12:00 London: the clocks went back on the 25th.
  const observedAt = "2026-10-28T12:00:00.000Z";

  it("emits London weekly rows with the stated point, and drops the rest by name", () => {
    const { cards, detailsByUrl } = parseQuestionOneVenuesApi(DIRECTORY);
    const { rows, dropped } = buildQuestionOneRows({ cards, detailsByUrl, observedAt });
    // Poole is every other Sunday; Histon and Sydney's Paddington are not London.
    expect(dropped).toEqual({ nonWeekly: 1, notLondon: 2, noSlot: 0 });
    expect(rows.map((row) => row.placeName)).toEqual([
      "Sporting Page, Chelsea",
      "Tower Bridge Arms, Tower Hill",
      "Royal Oak, Bethnal Green",
      "Hare and Billet, Blackheath",
    ]);
    expect(rows[2]).toEqual({
      id: "quiz-qo-pub-quiz-royal-oak-bethnal-green-wednesdays",
      venueId: null,
      placeName: "Royal Oak, Bethnal Green",
      lat: 51.5295878,
      lng: -0.0693438,
      kind: "quiz",
      startsAt: "2026-10-28T19:30:00+00:00",
      title: "Pub quiz — Wednesdays 7:30pm",
      detail: "Weekly pub quiz — every Wednesday 19:30 · E2 7RG · run by Question One",
      source: {
        label: "Question One",
        url: "https://questionone.com/venues/pub-quiz-royal-oak-bethnal-green-wednesdays/",
      },
      observedAt,
      confidence: "listed",
    });
  });

  it("names the pub only when name AND postcode or point agree", () => {
    const index = buildVenueResolverIndex([
      { pub_name: "Royal Oak", address: "73 Columbia Road, London E2 7RG", latitude: 51.52959, longitude: -0.06934 },
      { pub_name: "Royal Oak", address: "44 Tabard Street, London SE1 4JU", latitude: 51.4984, longitude: -0.0912 },
    ]);
    const { cards, detailsByUrl } = parseQuestionOneVenuesApi(DIRECTORY);
    const { rows } = buildQuestionOneRows({ cards, detailsByUrl, observedAt, venueIndex: index });
    const bethnalGreen = defined(rows.find((row) => row.placeName === "Royal Oak, Bethnal Green"));
    const [expected] = [...index.byNormalizedName.values()].flat().filter((c) => c.address.includes("E2 7RG"));
    expect(bethnalGreen.venueId).toBe(defined(expected).venueId);
    // Tower Bridge Arms states no postcode and no point, so it stays unnamed.
    expect(rows.find((row) => row.placeName.startsWith("Tower Bridge"))?.venueId).toBeNull();
  });
});
