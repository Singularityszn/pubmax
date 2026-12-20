import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { specialOfferEntries } from "@/lib/branchSpecialOffers";

const now = Date.parse("2026-12-20T01:10:00Z");

function pub(id: string) {
  const list = publishedOffers.filter((offer) => offer.venueId === id);
  expect(list).toHaveLength(1);
  return list[0]!;
}

it("keeps the two Cross Keys branches and their serving conditions separate", () => {
  const belper = pub("venue-uk-n907696513");
  const dunnington = pub("venue-uk-n3596195611");
  expect(dayDealsForVisit(belper, "2027-01-11", now)).toMatchObject([{
    title: "Monday cask ale £3 or Carling £3.95 a pint",
  }]);
  expect(dayDealsForVisit(belper, "2027-01-14", now)).toMatchObject([{
    title: "Thursday Carling for £3.95", terms: expect.stringContaining("Confirm the serving size"),
  }]);
  expect(offerSlots(belper, "2027-01-14", now)).toEqual([]);
  expect(slotsForVisit(dunnington, "2027-01-14", "12:30", now)).toMatchObject([{ title: "Pie and a pint for £12" }]);
  expect(slotsForVisit(dunnington, "2027-01-14", "16:00", now)).toEqual([]);
  expect(dayDealsForVisit(dunnington, "2027-01-11", now)).toEqual([]);
});

it.each(["venue-bri-1ugep5f", "venue-uk-w286269199"])("applies the December exclusions at %s", (id) => {
  const drinks = (date: string) => dayDealsForVisit(pub(id), date, now).map((d) => d.title);
  expect(drinks("2026-12-21")).toEqual([
    "Three small plates and a bottle of wine for £35", "Two alcohol-free cocktails for £8",
  ]);
  expect(drinks("2026-12-25")).toEqual([]);
  expect(drinks("2026-12-30")).not.toContain("Two cocktails for £16");
  expect(drinks("2027-01-08")).toContain("Two cocktails for £16");
  const sparkling = dayDealsForVisit(pub(id), "2027-01-08", now).find((d) => d.title.startsWith("30%"));
  expect(sparkling?.terms).toContain("Rewards app required");
});

it("keeps the Millstone residents’ breakfast window off the non-resident card", () => {
  const millstone = pub("venue-uk-w172313126");
  expect(slotsForVisit(millstone, "2027-01-10", "08:00", now)).toMatchObject([{
    title: "Residents’ premium breakfast for £15",
  }]);
  expect(slotsForVisit(millstone, "2027-01-10", "09:30", now)).toEqual([]);
  const card = new Map(specialOfferEntries).get(millstone.venueId);
  expect(card?.offers).toMatchObject([{ title: "Premium breakfast for non-residents and children" }]);
});

it("ends Southampton happy hour at 7pm without adding a start time or removing student terms", () => {
  const pubWithOffer = pub("venue-uk-w734773347");
  expect(pubWithOffer.town).toBe("Southampton");
  const date = "2027-01-11";
  expect(offerSlots(pubWithOffer, date, now)).toEqual([]);
  expect(dayDealsForVisit(pubWithOffer, date, Date.parse(date + "T18:59:00Z"))).toHaveLength(2);
  expect(dayDealsForVisit(pubWithOffer, date, Date.parse(date + "T19:00:00Z"))).toMatchObject([{
    title: "Student drinks from £2.50", terms: expect.stringContaining("valid student ID"),
  }]);
});

it("keeps the Red Lion age and group conditions on its alcohol-free menu", () => {
  const card = new Map(specialOfferEntries).get("venue-uk-n2294539976")!;
  expect(card.offers).toMatchObject([{ title: "18+ only · Alcohol-free mocktails" }]);
  for (const term of ["Crodino Spritz £7", "Hugo AF £6", "Berry Spritz £7", "Passionfruit Nojito £7", "10%", "six or more"]) {
    expect(card.offers[0]!.terms).toContain(term);
  }
});

it("keeps Friday bottle and shot prices with their own branches", () => {
  const friday = "2027-01-08";
  const cards = new Map(specialOfferEntries);
  for (const [id, bottle, shots] of [["venue-xrjcyj", "£19", "£7.50"], ["venue-uk-w694012606", "£21", "£8"]] as const) {
    expect(dayDealsForVisit(pub(id), friday, now)).toMatchObject([{ title: "Friday wine and fizz from " + bottle + " a bottle" }]);
    expect(cards.get(id)?.offers[0]?.title).toBe("Two shots or bombs for " + shots);
  }
});

it("ends the weekday cocktail window on time and keeps the winter breakfast restrictions", () => {
  const duke = pub("venue-uk-w284450394");
  const viking = pub("venue-uk-n645536091");
  expect(slotsForVisit(duke, "2027-01-12", "16:00", now)).toMatchObject([{ title: "Selected cocktails for £5" }]);
  expect(slotsForVisit(duke, "2027-01-12", "19:00", now)).toEqual([]);
  const checked = Date.parse(viking.checkedAt);
  expect(slotsForVisit(viking, "2027-01-13", "10:00", checked - 1)).toEqual([]);
  expect(slotsForVisit(viking, "2027-01-12", "10:00", checked)).toEqual([]);
  expect(slotsForVisit(viking, "2027-01-13", "10:00", checked)).toMatchObject([{
    terms: expect.stringContaining("Kids Breakfast excluded"),
  }]);
  expect(slotsForVisit(viking, "2027-01-13", "11:30", checked)).toEqual([]);
});

it("keeps Glasgow mixer supplements separate from the price of a spirit with a mixer", () => {
  const pubWithMixers = pub("venue-glw-1gwypyr");
  const drinks = (date: string) => dayDealsForVisit(pubWithMixers, date, Date.parse(pubWithMixers.checkedAt));
  const monday = drinks("2027-01-11").map((offer) => offer.title);
  expect(monday).toContain("House spirit and draught mixer for £3.50");
  expect(monday).toContain("House spirits for £3");
  expect(monday).toHaveLength(5);
  expect(drinks("2027-01-15")).toMatchObject([{ title: "Malt of the week for £4" }]);
  expect(drinks("2027-01-04")).toEqual([]);
  const extras = new Map(specialOfferEntries).get(pubWithMixers.venueId);
  expect(extras?.offers.map((offer) => offer.title)).toEqual(["Draught mixers for 50p", "Bottled mixers for £2"]);
});

it("offers a calendar time for confirmed breakfast hours only", () => {
  const inn = pub("venue-uk-n2434591290");
  const checked = Date.parse(inn.checkedAt);
  expect(slotsForVisit(inn, "2027-01-16", "09:00", checked)).toHaveLength(1);
  expect(slotsForVisit(inn, "2027-01-16", "11:00", checked)).toEqual([]);
  expect(slotsForVisit(inn, "2027-01-15", "09:00", checked)).toEqual([]);
  const cards = new Map(specialOfferEntries);
  for (const [id, instruction] of [
    ["venue-uk-n289912434", "Call ahead"],
    ["venue-uk-n3089635879", "Confirm times when booking"],
  ] as const) {
    expect(publishedOffers.some((offer) => offer.venueId === id)).toBe(false);
    expect(cards.get(id)?.offers[0]?.terms).toContain(instruction);
  }
});

it("ends the Manchester after-midnight ticket at 6am and keeps both December packages on New Year's Eve", () => {
  const eva = pub("venue-mcr-unp7t3");
  const seen = Date.parse(eva.checkedAt);
  expect(dayDealsForVisit(eva, "2026-12-30", seen)).toEqual([]);
  expect(dayDealsForVisit(eva, "2026-12-31", seen).map((deal) => deal.title)).toEqual([
    "New Year’s Eve tribute and two hours of drinks · £50", "New Year’s Eve tribute and one drink · £15",
  ]);
  const jan = "2027-01-01";
  expect(dayDealsForVisit(eva, jan, Date.parse(jan + "T05:59Z"))).toMatchObject([{
    title: "After-midnight entry with an Au Vodka bombshot · £10",
  }]);
  expect(dayDealsForVisit(eva, jan, Date.parse(jan + "T06:00Z"))).toEqual([]);
  expect(dayDealsForVisit(eva, "2027-01-02", seen)).toEqual([]);
  expect(offerSlots(eva, jan, seen)).toEqual([]);
});

it("changes Shrewley’s lunch offer to its cocktail offer at four without dropping the service charge", () => {
  const ox = pub("venue-uk-n349175366");
  const lunch = ox.windows.find((window) => window.start === "12:00")!;
  const seen = Date.parse(lunch.checkedAt!);
  const monday = "2027-01-11";
  expect(slotsForVisit(ox, monday, "15:59", seen - 1)).toEqual([]);
  expect(slotsForVisit(ox, monday, "15:59", seen)).toMatchObject([{
    title: "Lunch Club sandwich and drink for £9.50", terms: expect.stringContaining("discretionary 10%"),
  }]);
  expect(slotsForVisit(ox, monday, "16:00", seen)).toMatchObject([{
    title: "Two house cocktails for £15", terms: expect.stringContaining("discretionary 10%"),
  }]);
  expect(slotsForVisit(ox, monday, "20:00", seen)).toEqual([]);
});

it("keeps the Crofters lunch window separate from the advance Christmas booking", () => {
  const crofters = pub("venue-uk-n3361924658");
  const seen = Date.parse("2026-12-20T03:00:00Z");
  expect(dayDealsForVisit(crofters, "2026-12-22", Date.parse(crofters.checkedAt))).toEqual([]);
  const monday = "2026-12-21";
  expect(slotsForVisit(crofters, monday, "11:59", seen)).toEqual([]);
  expect(slotsForVisit(crofters, monday, "12:00", seen)).toMatchObject([{
    title: "December lunch menu · hot drinks from £2.90",
  }]);
  expect(slotsForVisit(crofters, monday, "15:00", seen)).toEqual([]);
  expect(dayDealsForVisit(crofters, monday, seen)).toEqual([]);
  expect(dayDealsForVisit(crofters, "2026-12-22", seen)).toMatchObject([{
    title: "Christmas menu · add a glass of port for £3",
    terms: expect.stringContaining("48 hours ahead"),
    source: expect.stringContaining("Crofters-Xmas-Menu-2026.pdf"),
  }]);
  expect(dayDealsForVisit(crofters, "2026-12-25", seen)).toEqual([]);
  expect(offerSlots(crofters, "2026-12-26", seen)).toEqual([]);
  expect(dayDealsForVisit(crofters, "2026-12-26", seen)).toHaveLength(1);
  expect(dayDealsForVisit(crofters, "2027-01-01", seen)).toEqual([]);
  expect(offerSlots(crofters, "2027-01-04", seen)).toEqual([]);
});

it("shows only the agreed Coventry happy hours and keeps Crewkerne's reduction separate from the price", () => {
  const quids = pub("venue-uk-n2025246222");
  const king = pub("venue-uk-n192049251");
  const seen = Date.parse("2026-12-20T05:00:00Z");
  expect(slotsForVisit(quids, "2026-12-20", "17:00", seen)).toMatchObject([{
    title: "Two for one on cocktails, gins and beers", terms: expect.stringContaining("Saturday"),
  }]);
  expect(slotsForVisit(quids, "2026-12-20", "19:30", seen)).toEqual([]);
  expect(offerSlots(quids, "2027-01-02", seen)).toEqual([]);
  expect(offerSlots(quids, "2027-01-03", seen)).toHaveLength(1);
  expect(slotsForVisit(king, "2026-12-21", "16:00", seen)).toMatchObject([{
    title: "Happy hour · 50p off draught pints", terms: expect.stringContaining("no final price"),
  }]);
  expect(offerSlots(king, "2026-12-22", seen)).toEqual([]);
  expect(slotsForVisit(king, "2026-12-23", "19:00", seen)).toEqual([]);
});

it("keeps breakfast times and eat-in burger conditions on their own menus", () => {
  const house = pub("venue-uk-n60874521");
  const cow = pub("venue-uk-w136173837");
  const seen = Date.parse("2026-12-20T05:00:00Z");
  expect(offerSlots(house, "2026-12-22", seen)).toEqual([]);
  expect(slotsForVisit(house, "2026-12-29", "07:00", seen)).toHaveLength(1);
  expect(slotsForVisit(house, "2027-01-02", "07:59", seen)).toEqual([]);
  expect(slotsForVisit(house, "2027-01-02", "08:00", seen)).toHaveLength(1);
  expect(slotsForVisit(house, "2027-01-02", "09:30", seen)).toEqual([]);
  expect(offerSlots(cow, "2026-12-24", seen)).toEqual([]);
  expect(slotsForVisit(cow, "2027-01-07", "18:00", seen)).toMatchObject([{
    title: "Thursday · eat-in burger, fries and a drink from £14", terms: expect.stringContaining("+£2"),
  }]);
  expect(slotsForVisit(cow, "2027-01-07", "20:30", seen)).toEqual([]);
});
