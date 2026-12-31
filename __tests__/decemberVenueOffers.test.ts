import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T09:00:00Z");
const pub = (id: string) => publishedOffers.find(p => p.venueId === id)!;

it("keeps the original Dartmouth cocktail link when two offers start at 3pm", () => {
  const venue = pub("venue-uk-w516841219");
  const when = Date.parse("2027-01-02T14:00:00Z");
  const slots = offerSlots(venue, "2027-01-02", when);
  const atThree = slots.filter(s => s.startsAt === Date.parse("2027-01-02T15:00:00Z"));
  // PubSchedule uses the first match for links that only have a start time.
  expect(atThree.map(s => s.title)).toEqual(["Two cocktails for £15", "Coffee Boat drinks from £1"]);
  expect(atThree.map(offerSlotKey)).toEqual([
    "1798902000000-1798909200000", "1798902000000-1798909200000-dartmouth-coffee-boat",
  ]);
  expect(atThree[1]?.pintDeal).toBeFalsy();
  expect(offerSlots(venue, "2027-01-05", when)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-09", "12:00", when)).toEqual([]);
});

it("shows the £4 Mancetter pints only during the weekday happy hour", () => {
  const venue = pub("venue-uk-w415712940");
  const at = (time: string) => slotsForVisit(venue, "2027-01-04", time, now);
  expect(at("15:59")).toEqual([]);
  expect(at("16:00")).toMatchObject([{ title: "Happy hour with selected draught pints for £4", pintDeal: true }]);
  expect(at("17:59")).toHaveLength(1);
  expect(at("18:00")).toEqual([]);
  expect(offerSlots(venue, "2027-01-09", now)).toEqual([]);
});

it("keeps the two Bath meal windows separate and preserves the booking and group restrictions", () => {
  const venue = pub("venue-uk-w183474167");
  expect(venue?.address).toContain("BA1 2EE");
  const at = (time: string) => slotsForVisit(venue, "2027-01-04", time, now);
  expect(at("11:59")).toEqual([]);
  expect(at("12:00")).toHaveLength(1);
  expect(at("15:59")[0]?.title).toBe("Lunch and a soft drink from £9");
  expect(at("15:59")[0]?.terms).toContain("175ml");
  expect(at("16:00")[0]?.title).toBe("One course and a drink for £14");
  expect(at("16:00")[0]?.terms).toContain("Pre-book for the whole table");
  expect(at("20:59")[0]?.terms).toContain("two hours");
  expect(at("21:00")).toEqual([]);
  expect(offerSlots(venue, "2027-01-09", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-04", now).some(slot => slot.pintDeal)).toBe(false);
  expect(offerSlots(venue, "2027-01-28", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-01", Date.parse("2026-12-30"))).toEqual([]);
});

it("keeps weekday app eligibility, Friday bottles and same-drink exclusions off timed slots", () => {
  const venue = pub("venue-uk-w183474167");
  expect(venue?.dayDeals).toBeDefined();
  const mon = dayDealsForVisit(venue, "2027-01-04", now);
  expect(mon.find(d => d.title.includes("pints"))?.terms).toContain("MiXR app");
  expect(mon.find(d => d.title.includes("mocktails"))?.terms).toContain("Sharing serves are excluded");
  expect(mon.some(d => d.title.includes("Prosecco"))).toBe(false);
  expect(dayDealsForVisit(venue, "2027-01-08", now).some(d => d.title.includes("Vinuva"))).toBe(true);
  expect(dayDealsForVisit(venue, "2027-01-28", now)).toEqual([]);
});

it("keeps a Saturday cutoff without inventing a happy-hour start, including where no times were published", () => {
  const venue = pub("venue-uk-n4020693773");
  expect(venue?.address).toContain("BA1 1SX");
  const sat = (time: string) => dayDealsForVisit(venue, "2027-01-09", Date.parse("2027-01-09T" + time + ":00Z"));
  expect(sat("17:59").some(d => d.title.includes("happy hour"))).toBe(true);
  expect(sat("18:00").some(d => d.title.includes("happy hour"))).toBe(false);
  expect(sat("18:00").some(d => d.title.includes("£7"))).toBe(true);
  expect(offerSlots(venue, "2027-01-09", now)).toEqual([]);
  const milton = pub("venue-uk-n1901459100");
  expect(milton.dayDeals?.find(d => d.title?.includes("happy hour"))?.until).toBeUndefined();
  expect(offerSlots(milton, "2027-01-09", now)).toEqual([]);
});

it("keeps the original Chester clock and excludes unresolved prices and eligibility", () => {
  const chester = pub("venue-uk-n6403547772");
  expect(chester.checkedAt).toBe("2026-12-19T19:16:40.482Z");
  const slots = offerSlots(chester, "2027-01-04", now);
  expect(slots.filter(s => s.start === "16:00")).toHaveLength(1);
  expect(slots.find(s => s.start === "12:00")?.checkedAt).toMatch(/^2026-12-28/);
  expect(pub("venue-uk-n210885932").windows.some(w => w.start === "12:00")).toBe(false);
  expect(pub("venue-mn77vs").dayDeals?.some(d => d.title?.includes("pints"))).toBe(false);
});

it("keeps verified branch lunch upgrades distinct from menus replaced for the festive period", () => {
  const meal = (id: string) => slotsForVisit(pub(id), "2027-01-04", "12:00", now)[0];
  expect(meal("venue-uk-n14346321735")?.title).toContain("£8.50");
  expect(meal("venue-glw-15hq6s")?.title).toContain("£9.50");
  expect(meal("venue-glw-15hq6s")?.terms).toContain("£2.50");
  expect(meal("venue-uk-n14346321735")?.pintDeal).toBeUndefined();
  expect(pub("venue-uk-n1644349435")).toBeUndefined();
  expect(pub("venue-uk-n376042756")).toBeUndefined();
});
