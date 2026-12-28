import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-03T08:00:00Z");
function branch(code: string) {
  const found = publishedOffers.filter((o) => o.venueId === "venue-uk-" + code);
  expect(found, code).toHaveLength(1);
  return found[0]!;
}

it.each([
  ["n251977368", "Chesham", "05", "14:59", "15:00", "18:59", "19:00", "£16"],
  ["n251977368", "Chesham", "10", "15:59", "16:00", "18:59", "19:00", "£16"],
  ["n5002591269", "Leeds", "04", "16:59", "17:00", "19:59", "20:00", "£6"],
  ["n9477107228", "Bournemouth", "07", "16:59", "17:00", "18:59", "19:00", "£15"],
  ["n4379221093", "Gateshead", "06", "15:59", "16:00", "22:59", "23:00", "£14"],
  ["n4379221093", "Gateshead", "08", "11:59", "12:00", "17:59", "18:00", "£14"],
  ["w455087794", "Newcastle upon Tyne", "07", "13:59", "14:00", "18:59", "19:00", "£15"],
  ["n27136305", "Warsash", "09", "09:29", "09:30", "11:59", "12:00", "£3"],
])("applies the printed limits at %s in %s on 2027-01-%s", (id, town, day, before, start, last, end, amount) => {
  const venue = branch(id);
  expect(venue.town).toBe(town);
  const at = (time: string) => slotsForVisit(venue, "2027-01-" + day, time, now);
  expect(at(before)).toEqual([]);
  const slots = at(start);
  expect(slots).toHaveLength(1);
  expect(slots[0]).toMatchObject({ start, end, source: venue.source });
  expect(slots[0]?.title).toContain(amount);
  expect(slots[0]?.pintDeal).toBeUndefined();
  expect(at(last)).toEqual(slots);
  expect(at(end)).toEqual([]);
  expect(offerSlots(venue, "2027-01-01", Date.parse("2026-12-30"))).toEqual([]);
  expect(offerSlots(venue, "2027-02-" + day, now)).toEqual([]);
});

it("respects closed days, the winter break and the end of the weekly specials", () => {
  for (const [code, day] of [["n251977368", "04"], ["n4379221093", "09"], ["n27136305", "10"], ["w455087794", "08"]] as const) {
    expect(offerSlots(branch(code), "2027-01-" + day, now)).toEqual([]);
  }
  const darcy = branch("n9477107228");
  expect(offerSlots(darcy, "2027-01-02", Date.parse("2026-12-30"))).toEqual([]);
  expect(branch("n27136305").terms).toContain("breakfast");
  expect(branch("w455087794").terms).toContain("Two mocktails for £10");
  expect(branch("n5002591269").terms).toContain("£10");
});

it("keeps the two Cheltenham addresses and closing times distinct across midnight", () => {
  for (const [code, number, opens, closes] of [
    ["w166151420", "72", "15:00", "03:00"],
    ["w166151453", "76", "16:00", "04:00"],
  ] as const) {
    const venue = branch(code);
    expect(venue.address).toBe(number + " High Street, Cheltenham, GL50 1EG");
    const [slot] = slotsForVisit(venue, "2027-01-06", "01:00", now);
    expect(slot).toMatchObject({ date: "2027-01-05", start: opens, end: closes });
    expect(slot?.title).toContain("£13");
    expect(slot?.terms).toContain("£18");
    expect(slotsForVisit(venue, "2027-01-06", closes, now)).toEqual([]);
  }
});

it("starts the wine list at 11:30 and keeps the group upgrade with brunch in Holmfirth", () => {
  const venue = branch("w334209881");
  const at = (time: string) => slotsForVisit(venue, "2027-01-06", time, now);
  expect(at("08:59")).toEqual([]);
  expect(at("09:00")).toHaveLength(1);
  expect(at("11:29")[0]?.terms).toContain("£2.90");
  expect(at("11:29")[0]?.terms).not.toContain("Prosecco");
  const both = at("11:30");
  expect(both).toHaveLength(2);
  expect(both[1]?.terms).toContain("£33");
  expect(both[1]?.terms).toContain("750ml");
  expect(at("16:00")).toEqual([]);
  expect(offerSlots(venue, "2027-01-05", now)).toEqual([]);
  const [brunch] = dayDealsForVisit(venue, "2027-01-10", now);
  expect(brunch?.title).toContain("£37");
  expect(brunch?.terms).toContain("whole group");
  expect(brunch?.source).not.toBe(venue.source);
});

it("keeps the Swindon wine deal on Fridays and meal upgrades out of pint results", () => {
  const queen = branch("w166217697");
  const friday = dayDealsForVisit(queen, "2027-01-08", now);
  expect(friday).toHaveLength(2);
  expect(friday[1]?.terms).toContain("250ml");
  expect(dayDealsForVisit(queen, "2027-01-09", now)).toHaveLength(1);
  const boot = branch("w470246195");
  for (const [day, price] of [["05", "£15"], ["06", "£13"], ["07", "£8"], ["08", "£13"]] as const) {
    const [meal] = dayDealsForVisit(boot, "2027-01-" + day, now);
    expect(meal?.title).toContain(price);
    expect(meal?.terms).toContain("£1.30");
  }
  expect(dayDealsForVisit(boot, "2027-01-09", now)).toEqual([]);
  const oxford = branch("n30969136");
  expect(oxford.town).toBe("Manchester");
  expect(dayDealsForVisit(oxford, "2027-01-10", now)[0]?.title).toContain("Two for one");
  for (const venue of [queen, boot, oxford]) expect(venue.windows).toEqual([]);
});
