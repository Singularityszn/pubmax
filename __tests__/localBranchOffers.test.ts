import { expect, it } from "vitest";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueMenuNote } from "@/lib/menuTerms";
import { matchesOfferFilter } from "@/lib/offerFacts";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";

const checked = Date.parse("2026-12-26T05:00:00Z");
const venue = (id: string) => publishedOffers.find((entry) => entry.venueId === id)!;

it("shows Bournemouth bottle offers only on the published days and keeps full cocktail prices", async () => {
  const pub = venue("venue-uk-n1436288414");
  expect(pub).toBeDefined();
  const now = Date.parse("2026-12-29T12:00:00Z");
  const on = (date: string) => dayDealsForVisit(pub, date, now);
  expect(on("2026-12-31")).toEqual([]);
  expect(on("2027-01-01")).toEqual([]);
  expect(on("2027-01-04")).toMatchObject([
    { title: "Two-for-one cocktails and mocktails", terms: expect.stringContaining("Sharing serves are excluded") },
    { title: "Bottled Corona for £3.45", terms: expect.stringContaining("MiXR") },
  ]);
  expect(on("2027-01-08").map((deal) => deal.title)).toEqual([
    "Two-for-one cocktails and mocktails", "Vinuva Prosecco for £20 a bottle",
  ]);
  expect(on("2027-01-09")).toHaveLength(1);
  expect(offerSlots(pub, "2027-01-04", now)).toEqual([]);
  const { rows } = await ukPriceBundleRowsFor(pub.venueId);
  const menu = rows.filter((r) => r.sourceUrl === pub.source && r.observedAt === "2026-07-13");
  expect(menu.find((r) => r.drinkLabel === "Classic Mojito")).toMatchObject({ priceGbp: 13.25, menuOnly: true });
  expect(menu.filter((r) => r.drinkLabel?.endsWith("Mojito"))).toHaveLength(8);
  expect(venueMenuNote(pub.venueId)).toContain("Lip Sharer");
  expect(on("2027-01-04")[1]?.terms).toMatch(/£4.45.*pint.*£4.75.*glass of wine/);
  expect(venueMenuNote(pub.venueId)).toMatch(/MiXR.*£4.45.*£4.75.*£3.45/);
  expect(venueMenuNote("venue-liv-1r7f0hm")).toMatch(/checked on 29 December 2026.*no effective date/i);
});

it("keeps three untimed two-for-one offers separate from a promised happy hour", () => {
  for (const id of ["venue-uk-n352650635", "venue-mn77vs", "venue-uk-n369119286"]) {
    const deals = untimedBranchOffers(id)?.deals ?? [];
    const offers = deals.filter((deal) => deal.title === "Two-for-one cocktails and mocktails");
    expect(offers).toHaveLength(1);
    expect(offers[0]?.terms).toContain("Ask the bar when");
    expect(deals.some((deal) => deal.title.includes("shots"))).toBe(true);
    expect(venueMenuNote(id)).toContain("Ask when");
  }
});

it("shows the Lazy Fox classic cocktail offer on Fridays except the published closure", () => {
  const pub = venue("venue-uk-w127099420");
  expect(pub).toBeDefined();
  const now = Date.parse("2026-12-30T13:00:00Z");
  expect(dayDealsForVisit(pub, "2027-01-08", now)).toMatchObject([{ title: "Two classic cocktails for the price of one" }]);
  expect(dayDealsForVisit(pub, "2027-01-01", now)).toEqual([]);
  expect(dayDealsForVisit(pub, "2027-01-09", now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-08", now)).toEqual([]);
});

it("offers the two Cardiff pint prices only in the operator's windows", () => {
  const mocka = venue("venue-uk-n7874013283");
  const friday = offerSlots(mocka, "2027-01-08", checked);
  const saturday = offerSlots(mocka, "2027-01-09", checked);
  expect(friday.filter((slot) => slot.pintDeal)).toMatchObject([
    { title: "Madrí £4.50 or Peroni £5 a pint", start: "15:00", end: "20:00" },
  ]);
  expect(saturday.filter((slot) => slot.pintDeal)).toMatchObject([{ start: "12:00", end: "17:00" }]);
  expect(friday.some((slot) => slot.title === "Two selected cocktails for £12")).toBe(true);
  expect(saturday.some((slot) => slot.title === "Two selected cocktails for £12")).toBe(false);
  expect(friday.every((slot) => slot.terms.includes("event days"))).toBe(true);
  expect(offerSlots(mocka, "2026-12-28", checked)).toEqual([]);
  expect(offerSlots(mocka, "2027-01-09", Date.parse("2027-01-09T17:00:00Z"))).toEqual([]);
});

it("keeps Retro's end time without inventing an opening time or a calendar event", () => {
  const retro = venue("venue-uk-n7874013280");
  expect(offerSlots(retro, "2027-01-09", checked)).toEqual([]);
  expect(dayDealsForVisit(retro, "2027-01-09", checked).some((deal) => deal.title.includes("£4 pints"))).toBe(true);
  expect(dayDealsForVisit(retro, "2027-01-09", Date.parse("2027-01-09T21:00:00Z"))).toEqual([]);
  expect(dayDealsForVisit(retro, "2027-01-08", Date.parse("2027-01-08T22:00:00Z")).length).toBeGreaterThan(0);
  expect(untimedBranchOffers(retro.venueId)?.deals.some((deal) => deal.title === "Four shooters for £15")).toBe(true);
});

it("separates a meal deal from Vero Moderno's shorter happy hour", () => {
  const slots = offerSlots(venue("venue-mcr-18ruxxm"), "2027-01-05", checked);
  expect(slots).toHaveLength(4);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(4);
  expect(slots.filter((slot) => slot.pintDeal)).toMatchObject([{ title: "House beer pints for £5", start: "15:00", end: "18:00" }]);
  expect(slots.find((slot) => slot.title.includes("Two courses"))).toMatchObject({ start: "12:00", end: "17:00" });
});

it("keeps both source checks at the Barrel Drop and gives the overlapping offers different keys", () => {
  const pub = venue("venue-uk-n2383902858");
  const friday = offerSlots(pub, "2027-01-08", checked);
  expect(friday).toHaveLength(2);
  expect(new Set(friday.map(offerSlotKey)).size).toBe(2);
  expect(pub.checkedAt).toBe("2026-12-17T10:09:25.316Z");
  expect(friday.find((slot) => slot.title.includes("house spirit"))?.checkedAt).toBe("2026-12-25T23:27:12.462Z");
  expect(dayDealsForVisit(pub, "2027-01-10", checked)).toHaveLength(2);
});

it("uses only the published dates for The Castle and keeps the last day inclusive", () => {
  const pub = venue("venue-q92xb4");
  expect(offerSlots(pub, "2026-12-26", checked)).toMatchObject([{ title: "Merry Margaritas for £7", start: "12:00", end: "22:00" }]);
  expect(offerSlots(pub, "2027-01-01", checked)).toMatchObject([{ title: "Bloody Marys for £7" }]);
  expect(offerSlots(pub, "2027-01-08", checked)).toEqual([]);
});

const january = Date.parse("2027-01-04T12:00:00Z");

it("keeps Pottergate's £15 cocktail pair inside the daily window", () => {
  const drawingRooms = venue("venue-uk-w138504756");
  expect(drawingRooms?.address).toEqual(expect.stringContaining("NR2 1DS"));
  expect(slotsForVisit(drawingRooms, "2027-01-04", "16:00", january)).toMatchObject([
    { title: expect.stringContaining("two cocktails for £15"), end: "20:00" },
  ]);
  expect(slotsForVisit(drawingRooms, "2027-01-04", "20:00", january)).toEqual([]);
});

it("keeps The Lark's Friday and Saturday pair prices out of the verified pint filter", () => {
  const lark = venue("venue-uk-n11524533257");
  expect(lark?.town).toBe("Lisburn");
  const friday = offerSlots(lark, "2027-01-08", january);
  const saturday = offerSlots(lark, "2027-01-09", january);
  expect(friday).toMatchObject([{ start: "16:00", end: "19:00" }]);
  expect(saturday).toMatchObject([{ start: "15:00", end: "17:00" }]);
  for (const offer of [...friday, ...saturday]) {
    expect(offer.terms).toContain("two Kopparberg £11 or two Coors £9");
    expect(offer.terms).toMatch(/pint assumed/i);
    expect(offer.pintDeal).toBeFalsy();
  }
  expect(offerSlots(lark, "2027-01-10", january)).toEqual([]);
});

it("distinguishes Old Bell's printed Guinness pint from the New Buckenham starting price", () => {
  const bell = venue("venue-uk-w1046982029");
  const king = venue("venue-uk-w872984114");
  expect(bell?.town).toBe("Harpenden");
  expect(king?.area).toBe("New Buckenham");
  expect(offerSlots(bell, "2027-01-07", january)).toMatchObject([{
    pintDeal: true, title: expect.stringContaining("£5 Guinness pint"),
    terms: expect.stringContaining("Level Head or Madri £5 (pint assumed)"),
  }]);
  const [offer] = offerSlots(king, "2027-01-07", january);
  expect(offer!.title).toContain("Guinness £5.50");
  expect(offer!.title + offer!.terms).not.toContain("£4.60");
  expect(offer!.pintDeal).toBeFalsy();
});

it("keeps the three £7 Stamford cocktails on their own days without timed slots", () => {
  const copper = venue("venue-uk-n5077807786");
  expect(copper?.address).toEqual(expect.stringContaining("PE9 2DP"));
  for (const [date, title] of [
    ["2027-01-06", "Pornstar Martinis for £7"],
    ["2027-01-07", "All sour cocktails for £7"],
    ["2027-01-08", "All Long Island flavours for £7"],
  ] as const) {
    expect(dayDealsForVisit(copper, date, january)).toMatchObject([{ title }]);
    expect(offerSlots(copper, date, january)).toEqual([]);
  }
  expect(dayDealsForVisit(copper, "2027-01-09", january)).toEqual([]);
});

it("skips unconfirmed festive hours for both daily cards and timed offers", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  const pints = venue("venue-uk-w1046982029");
  const pairs = venue("venue-uk-n11524533257");
  const cocktails = venue("venue-uk-n5077807786");
  for (const pub of [pints, pairs, cocktails]) {
    expect(publishedOffers.filter((entry) => entry.venueId === pub.venueId)).toHaveLength(1);
    for (const date of ["2026-12-31", "2027-01-01"]) {
      expect(offerSlots(pub, date, now)).toEqual([]);
      expect(dayDealsForVisit(pub, date, now)).toEqual([]);
    }
  }
  expect(dayDealsForVisit(cocktails, "2026-12-30", now)).toHaveLength(1);
  expect(slotsForVisit(pairs, "2027-01-02", "15:00", now)).toHaveLength(1);
  expect(slotsForVisit(pairs, "2027-01-02", "17:00", now)).toEqual([]);
});

it("keeps a Lisburn pair out of ordinary drink prices and single-pint filters", async () => {
  const lark = venue("venue-uk-n11524533257");
  const [pair] = slotsForVisit(lark, "2027-01-08", "16:00", january);
  expect(pair!.terms).toContain("two Coors £9");
  expect(matchesOfferFilter(pair!, "happyHour")).toBe(true);
  expect(matchesOfferFilter(pair!, "pintDeal")).toBe(false);
  expect(matchesOfferFilter(pair!, "twoForOne")).toBe(false);
  const { drinkMenu = [], listedPrice } = await readHarvestOverlayPrices(lark.venueId, []);
  expect(drinkMenu.some((drink) => drink.category === "beer")).toBe(true);
  expect(drinkMenu.some((drink) => /Coors/i.test(drink.name) && [4.5, 9].includes(drink.priceGbp))).toBe(false);
  expect(listedPrice).toMatchObject({ priceGbp: 5, drinkLabel: "Lager" });
});

it.each([
  "venue-uk-w104281176", "venue-uk-w135185640", "venue-uk-n749415399", "venue-uk-w519614939",
])("finds the £4 happy hour at %s without guessing its closing time", (id) => {
  const pub = venue(id);
  for (const date of ["2027-01-08", "2027-01-09"]) {
    const cards = dayDealsForVisit(pub, date, january).filter((card) => matchesOfferFilter(card, "happyHour"));
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title).toContain("Selected drinks for £4");
    expect(cards[0]?.terms).toContain("from 4pm until closing");
    expect(slotsForVisit(pub, date, "17:00", january)).toEqual([]);
  }
  expect(dayDealsForVisit(pub, "2027-01-10", january)).toEqual([]);
});
