import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const checked = Date.parse("2026-12-26T06:00:00Z");
const offer = (id: string) => publishedOffers.find((row) => row.venueId === id)!;

it("applies the Bristol pint deal at different hours on weekdays, Friday and Sunday", () => {
  const supreme = offer("venue-uk-w125763130");
  const pints = (date: string, now = checked) => offerSlots(supreme, date, now)
    .filter((slot) => slot.pintDeal)
    .map(({ start, end, title }) => [start, end, title]);
  const title = "Selected draught pints for £3.50";
  expect(pints("2027-01-07")).toEqual([["14:00", "18:00", title]]);
  expect(pints("2027-01-08")).toEqual([["16:00", "19:00", title]]);
  expect(pints("2027-01-10")).toEqual([["18:00", "20:00", title]]);
  expect(pints("2027-01-10", Date.parse("2027-01-10T20:00:00Z"))).toEqual([]);
  expect(pints("2026-12-31")).toEqual([]);
});

it("keeps the weekday price and Tuesday price together without inventing a start time", () => {
  const cambridge = offer("venue-liv-inhodj");
  const titles = (date: string) => dayDealsForVisit(cambridge, date, checked).map((d) => d.title).sort();
  expect(titles("2027-01-05")).toEqual(["Carlsberg pint for £3.25", "Cask Ale pint for £2.80"]);
  expect(titles("2027-01-06")).toEqual(["Carlsberg pint for £3.25"]);
  expect(titles("2027-01-08")).toEqual([]);
  expect(offerSlots(cambridge, "2027-01-05", checked)).toEqual([]);
});

it("retains the plate deal while the two cocktail offers are excluded over Christmas", () => {
  const victoria = offer("venue-uk-w217874959");
  const titles = (date: string) => dayDealsForVisit(victoria, date, checked).map((d) => d.title);
  expect(titles("2026-12-29")).toEqual(["Three small plates and a bottle of wine for £35"]);
  expect(titles("2027-01-05")).toEqual(expect.arrayContaining(["Two cocktails for £16", "Two alcohol-free cocktails for £8"]));
});

it("preserves the branch source and any individual link on an unscheduled offer", () => {
  const commercial = untimedBranchOffers("venue-lds-1ndou3j");
  expect(commercial?.deals).toContainEqual({
    title: "Two bottled ciders for £7.50",
    terms: "Mix and match. Non-alcoholic options available.",
    url: "https://www.craftunionpubs.com/pubs/commercial-armley/offers/bottled-cider-offer",
  });
  const dessert = untimedBranchOffers("venue-uk-w103463311")?.deals.find((row) => row.title.includes("mini dessert"));
  expect(dessert?.url).toBe("https://www.threebishops.co.uk/food/");
});

it("updates the two-bottle price in Gateshead without changing the terms of the Leeds offer", () => {
  const cider = (id: string) => untimedBranchOffers(id)?.deals.filter((d) => d.url?.endsWith("/bottled-cider-offer"));
  expect(cider("venue-uk-w443962829")).toEqual([{
    title: "Two bottled ciders for £6.50",
    terms: "Mix and match. Non-alcoholic options available.",
    url: "https://www.craftunionpubs.com/pubs/dun-cow-hotel-gateshead/offers/bottled-cider-offer",
  }]);
  expect(cider("venue-lds-1japdeo")).toEqual([{
    title: "Two bottled ciders for £7",
    terms: "Mix and match.",
    url: "https://www.craftunionpubs.com/pubs/new-travellers-rest-leeds/offers/bottled-cider-offer",
  }]);
});
