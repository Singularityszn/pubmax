import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";

const now = Date.parse("2027-01-04T09:00:00Z");
function atClub(ref: string) {
  const id = "venue-uk-" + ref;
  const club = reviewedBaseClub(id);
  expect(club, id).toBeDefined();
  const entries = publishedOffers.filter((entry) => entry.venueId === id);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ name: club!.name, town: club!.city, address: club!.address });
  return entries[0]!;
}

it.each([
  ["w1209423102", "04", "17:59", "18:00", "19:59", "20:00", "£20", "Japanese Orchard"],
  ["n2396355960", "08", "18:59", "19:00", "05:59", "06:00", "Two for one", "withdraw"],
  ["n2396355960", "10", "20:59", "21:00", "02:59", "03:00", "Two for one", "withdraw"],
  ["n159280620", "09", "22:59", "23:00", "03:59", "04:00", "£2", "extra"],
  ["n59740821", "09", "17:59", "18:00", "19:59", "20:00", "£17", "£39.95"],
])("uses the stated club hours for %s on 2027-01-%s", (ref, day, before, start, last, end, amount, condition) => {
  const venue = atClub(ref);
  const date = "2027-01-" + day;
  const finish = end < start ? "2027-01-" + String(Number(day) + 1).padStart(2, "0") : date;
  const during = slotsForVisit(venue, date, start, now);
  expect(during).toHaveLength(1);
  expect(during[0]).toMatchObject({ start, end, date });
  expect(during[0]?.pintDeal).toBeUndefined();
  expect(during[0]?.title).toContain(amount);
  expect(during[0]?.terms).toContain(condition);
  expect(slotsForVisit(venue, date, before, now)).toEqual([]);
  expect(slotsForVisit(venue, finish, last, now)).toEqual(during);
  expect(slotsForVisit(venue, finish, end, now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-01", Date.parse("2026-12-30"))).toEqual([]);
  expect(offerSlots(venue, "2027-02-" + day, now)).toEqual([]);
});

it("keeps private hire and closed weekdays out of the calendar", () => {
  const sonnys = atClub("w1209423102");
  expect(offerSlots(sonnys, "2027-01-10", now)).toEqual([]);
  expect(sonnys.terms).toContain("two draught pints for £12");
  expect(offerSlots(atClub("n2396355960"), "2027-01-07", now)).toEqual([]);
  expect(offerSlots(atClub("n159280620"), "2027-01-07", now)).toEqual([]);
  expect(offerSlots(atClub("n59740821"), "2027-01-08", now)).toEqual([]);
});

it("keeps event days separate from exact service hours and separates ticket prices", () => {
  const deals = (id: string, day: string) => {
    const venue = atClub(id);
    expect(venue.windows).toEqual([]);
    return dayDealsForVisit(venue, "2027-01-" + day, now);
  };
  expect(deals("w1247828048", "06")).toEqual([]);
  for (const day of ["07", "08", "09"]) {
    const [deal] = deals("w1247828048", day);
    expect(deal?.terms).toContain("Hey Liverpool");
    expect(deal?.terms).toContain("before midnight");
    expect(deal?.terms).toContain("£4");
  }
  expect(deals("w1247828048", "10")).toEqual([]);
  expect(deals("w1041627288", "07")[0]?.terms).toContain("three for £5");
  expect(deals("w1041627288", "08")[0]?.title).toContain("Two for one");
  expect(deals("w1041627288", "09")).toEqual([]);
  expect(deals("w145609322", "06")[0]?.title).toContain("£2.30");
  expect(deals("w145609322", "09")[0]?.title).toContain("from £2.90");
  expect(deals("w145609322", "08")).toEqual([]);
  expect(deals("w145609322", "30")).toEqual([]);
});
