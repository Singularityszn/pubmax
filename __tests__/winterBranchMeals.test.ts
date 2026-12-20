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
