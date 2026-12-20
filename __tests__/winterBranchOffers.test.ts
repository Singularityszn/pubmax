import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T15:00:00Z");

function pub(id: string) {
  const results = publishedOffers.filter(row => row.venueId === id);
  expect(results).toHaveLength(1);
  return results[0]!;
}

it("ends the Blue Bell bitter offer at 7pm midweek and 8pm on Saturday", () => {
  const venue = pub("venue-uk-n11003047705");
  expect(slotsForVisit(venue, "2026-12-22", "16:59", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-22", "17:00", now)[0]?.title).toContain("£4");
  expect(slotsForVisit(venue, "2026-12-22", "19:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-19", "19:59", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2026-12-19", "20:00", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-25", now)).toEqual([]);
});

it("shows weekend cask prices and Shifnal bundles without making up service hours", () => {
  const bear = pub("venue-uk-w525153928");
  expect(dayDealsForVisit(bear, "2026-12-20", now)[0]?.terms).toContain("£4 a pint or £2 a half");
  expect(dayDealsForVisit(bear, "2026-12-21", now)).toEqual([]);
  expect(offerSlots(bear, "2026-12-20", now)).toEqual([]);
  const bell = pub("venue-uk-n1472889698");
  expect(dayDealsForVisit(bell, "2026-12-21", now)).toHaveLength(3);
  expect(dayDealsForVisit(bell, "2026-12-20", now)).toHaveLength(2);
  expect(dayDealsForVisit(bell, "2026-12-24", now)).toEqual([]);
});

it("limits the New Year's Eve wine to the included two hours", () => {
  const venue = pub("venue-uk-w1213682898");
  expect(slotsForVisit(venue, "2026-12-31", "19:30", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-31", "20:00", now)[0]?.terms).toContain("£60 per person");
  expect(slotsForVisit(venue, "2026-12-31", "22:00", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-07", now)).toEqual([]);
});

it.each([
  ["venue-bri-9c4bsj", "£3.95", "bristol-harbourside"],
  ["venue-uk-w165349803", "£4.45", "central-newcastle"],
])("keeps the right price, source and holiday exclusions for %s", (id, price, slug) => {
  const venue = pub(id);
  expect(offerSlots(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-04", now)[0]?.title).toContain(price);
  expect(slotsForVisit(venue, "2027-01-04", "15:59", now)[0]?.source).toContain(slug + "/offers/lunch-and-a-drink");
  expect(slotsForVisit(venue, "2027-01-04", "16:00", now)[0]?.terms).toContain("Pre-booking");
  expect(slotsForVisit(venue, "2027-01-04", "21:00", now)).toEqual([]);
});

it("keeps Shoreditch Monday specials separate from two-for-one hours", () => {
  const venue = pub("venue-uk-w163997057");
  expect(offerSlots(venue, "2027-01-04", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-04", now).map(row => row.title)).toContain("£5 margaritas");
  expect(slotsForVisit(venue, "2027-01-05", "17:59", now)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-05", "18:00", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-09", "17:59", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-09", "18:00", now)).toEqual([]);
});

it("keeps The Weavers' two New Year's Eve sittings separate, including at 6pm", () => {
  const venue = pub("venue-uk-w1220567429");
  const date = "2026-12-31";
  const starts = (time: string) => slotsForVisit(venue, date, time, now).map(slot => slot.start);
  expect(starts("15:59")).toEqual([]);
  expect(starts("16:00")).toEqual(["16:00"]);
  expect(starts("17:59")).toEqual(["16:00"]);
  expect(starts("18:00")).toEqual(["18:00"]);
  expect(starts("19:59")).toEqual(["18:00"]);
  expect(starts("20:00")).toEqual([]);
  expect(offerSlots(venue, date, Date.parse("2026-12-31T18:00:00Z"))).toHaveLength(1);
  expect(offerSlots(venue, "2026-12-24", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-07", now)).toEqual([]);
});

it("limits Chester's cask and cider price to its three stated days", () => {
  const venue = pub("venue-uk-n5196239993");
  const afterCheck = Date.parse("2026-12-19T16:00:00Z");
  for (const date of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    expect(dayDealsForVisit(venue, date, afterCheck)[0]?.title).toBe("£4 pints of cask ale or keg cider");
    expect(offerSlots(venue, date, afterCheck)).toEqual([]);
  }
  expect(dayDealsForVisit(venue, "2026-12-23", afterCheck)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-28", afterCheck)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-19", afterCheck)).toEqual([]);
});

it("keeps games night and the steak deal out of calendar slots without closing times", () => {
  const afterCheck = Date.parse("2026-12-19T16:00:00Z");
  const wick = pub("venue-uk-w57869026");
  expect(dayDealsForVisit(wick, "2026-12-21", afterCheck)[0]?.terms).toContain("Mondays from 6pm");
  expect(dayDealsForVisit(wick, "2026-12-28", afterCheck)).toEqual([]);
  expect(offerSlots(wick, "2026-12-21", afterCheck)).toEqual([]);
  const harvest = pub("venue-uk-w423307393");
  expect(dayDealsForVisit(harvest, "2026-12-23", afterCheck)[0]?.title).toContain("£20");
  expect(offerSlots(harvest, "2026-12-23", afterCheck)).toEqual([]);
  expect(dayDealsForVisit(harvest, "2026-12-22", afterCheck)).toEqual([]);
});

it("offers only the last confirmed King Arthur session and ends it at 7pm", () => {
  const walsall = pub("venue-uk-w206714296");
  const read = Date.parse("2026-12-19T16:00:00Z");
  const date = "2026-12-20";
  expect(slotsForVisit(walsall, date, "11:59", read)).toEqual([]);
  expect(slotsForVisit(walsall, date, "12:00", read)[0]?.title).toContain("£3.50");
  expect(slotsForVisit(walsall, date, "18:59", read)[0]?.terms).toContain("Challenge 25");
  expect(slotsForVisit(walsall, date, "19:00", read)).toEqual([]);
  expect(offerSlots(walsall, "2026-12-21", read)).toEqual([]);
  expect(offerSlots(walsall, "2026-12-27", read)).toEqual([]);
});

it("keeps the pie and steak conditions on Thursdays and the Water Rat deal on Fridays and Saturdays", () => {
  const read = Date.parse("2026-12-19T16:00:00Z");
  const william = pub("venue-uk-w728206445");
  const lock = pub("venue-uk-n14038952358");
  const water = pub("venue-uk-w1241766108");
  expect(dayDealsForVisit(william, "2027-01-07", read)[0]?.title).toContain("with any pie");
  expect(dayDealsForVisit(lock, "2027-01-07", read)[0]?.terms).toContain("Thursday evenings");
  expect(dayDealsForVisit(william, "2026-12-24", read)).toEqual([]);
  expect(dayDealsForVisit(lock, "2027-01-08", read)).toEqual([]);
  expect(dayDealsForVisit(water, "2026-12-19", read)[0]?.title).toContain("£5");
  expect(dayDealsForVisit(water, "2027-01-08", read)).toHaveLength(1);
  expect(dayDealsForVisit(water, "2027-01-10", read)).toEqual([]);
  expect(offerSlots(water, "2027-01-08", read)).toEqual([]);
});

it("keeps Henley's simultaneous lunch prices separate and respects the weekday service gap", () => {
  const henley = pub("venue-uk-w963016257");
  const reviewed = Date.parse("2026-12-19T17:15:00Z");
  const sunday = offerSlots(henley, "2026-12-20", reviewed);
  expect(sunday.map(slot => slot.title)).toEqual([
    "Sandwich, fries and a soft drink for £13", "Sandwich, fries and a pint or wine for £16",
  ]);
  expect(new Set(sunday.map(offerSlotKey)).size).toBe(2);
  expect(offerSlots(henley, "2026-12-21", reviewed)).toEqual([]);
  expect(dayDealsForVisit(henley, "2026-12-21", Date.parse("2026-12-21T15:59:00Z"))).toHaveLength(2);
  expect(dayDealsForVisit(henley, "2026-12-21", Date.parse("2026-12-21T16:00:00Z"))).toEqual([]);
});

it("keeps the Thursday finish discrepancy visible and the Friday calendar exact", () => {
  const remedy = pub("venue-uk-n3799113615");
  const beforeClose = Date.parse("2027-01-07T21:59:00Z");
  expect(offerSlots(remedy, "2027-01-07", beforeClose)).toEqual([]);
  const thursday = dayDealsForVisit(remedy, "2027-01-07", beforeClose);
  expect(thursday[0]?.title).toContain("£4.50");
  expect(thursday[0]?.terms).toContain("10.30pm");
  expect(dayDealsForVisit(remedy, "2027-01-07", beforeClose + 60_000)).toEqual([]);
  expect(offerSlots(remedy, "2027-01-08", beforeClose)).toMatchObject([
    { title: "Two identical cocktails for £14", start: "17:00", end: "19:00" },
  ]);
});

it("respects the Christmas closure and both £1-off boundaries at the Cholmeley Arms", () => {
  const pubDeal = pub("venue-uk-w307069986");
  const reviewed = Date.parse("2026-12-19T17:15:00Z");
  for (const date of ["2026-12-29", "2026-12-30"]) expect(offerSlots(pubDeal, date, reviewed)).toEqual([]);
  expect(slotsForVisit(pubDeal, "2026-12-22", "16:59", reviewed)).toEqual([]);
  expect(slotsForVisit(pubDeal, "2026-12-22", "17:00", reviewed)[0]?.title).toBe("£1 off a pint");
  expect(slotsForVisit(pubDeal, "2026-12-22", "19:00", reviewed)).toEqual([]);
});

it("keeps the Silver Oyster breakfast and three individual drinks inside weekend service", () => {
  const venue = pub("venue-uk-w230647600");
  const checked = Date.parse("2026-12-19T18:00:00Z");
  const date = "2026-12-20";
  expect(slotsForVisit(venue, date, "08:59", checked)).toEqual([]);
  const atBreakfast = slotsForVisit(venue, date, "09:00", checked);
  expect(atBreakfast.map(slot => slot.title)).toEqual([
    "Breakfast with tea or coffee from £8.95", "Tea for £1.85", "Coffee for £1.85", "Fruit juice for £1.50",
  ]);
  expect(new Set(atBreakfast.map(offerSlotKey)).size).toBe(4);
  expect(slotsForVisit(venue, date, "11:00", checked)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-21", "10:00", checked)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-26", "10:00", checked)).toEqual([]);
});

it("flags conflicting hours at The Crown without assigning a calendar time", () => {
  const venue = pub("venue-uk-w168978531");
  const before = Date.parse("2026-12-21T11:44:00Z");
  expect(offerSlots(venue, "2026-12-21", before)).toEqual([]);
  const breakfast = dayDealsForVisit(venue, "2026-12-21", before);
  expect(breakfast).toHaveLength(1);
  expect(breakfast[0]?.terms).toContain("Call ahead");
  expect(dayDealsForVisit(venue, "2026-12-21", before + 60_000)).toEqual([]);
});

it("limits the Duke of Wellington welcome drink to the preordered New Year's Eve dinner", () => {
  const venue = pub("venue-uk-w326804532");
  const checked = Date.parse("2026-12-19T18:00:00Z");
  expect(offerSlots(venue, "2026-12-24", checked)).toEqual([]);
  expect(offerSlots(venue, "2026-12-31", checked)).toMatchObject([
    { title: "Three courses and a welcome drink for £50", start: "18:00", end: "21:00", terms: expect.stringContaining("Pre-order only") },
  ]);
  expect(slotsForVisit(venue, "2026-12-31", "21:00", checked)).toEqual([]);
  expect(offerSlots(venue, "2027-01-07", checked)).toEqual([]);
});

it("uses the Holly Bush bar hours, leaves out the festive break and separates the lunch reward", () => {
  const branch = pub("venue-uk-w1332657413");
  const checked = Date.parse("2026-12-19T19:00:00Z");
  expect(slotsForVisit(branch, "2026-12-21", "13:59", checked)).toEqual([]);
  expect(slotsForVisit(branch, "2026-12-21", "14:00", checked)).toMatchObject([
    { end: "22:00", terms: expect.stringContaining("Carlsberg £3.99") },
  ]);
  const lunch = slotsForVisit(branch, "2026-12-23", "12:30", checked);
  expect(lunch).toHaveLength(2);
  expect(new Set(lunch.map(offerSlotKey)).size).toBe(2);
  expect(lunch.some(slot => slot.terms.includes("stamps"))).toBe(true);
  for (const date of ["2026-12-24", "2026-12-29", "2027-01-06"]) {
    expect(offerSlots(branch, date, checked)).toEqual([]);
    expect(dayDealsForVisit(branch, date, checked)).toEqual([]);
  }
  expect(slotsForVisit(branch, "2027-01-07", "15:00", checked)).toHaveLength(1);
});

it("limits the Church Street Tavern £5 pint to the stated hours before its Christmas closure", () => {
  const branch = pub("venue-uk-w482267185");
  const checked = Date.parse("2026-12-19T19:00:00Z");
  expect(slotsForVisit(branch, "2026-12-23", "16:59", checked)).toEqual([]);
  expect(slotsForVisit(branch, "2026-12-23", "17:00", checked)).toMatchObject([
    { end: "19:00", title: "The Fiver Hours · £5 each", terms: expect.stringContaining("a pint of house beer") },
  ]);
  expect(slotsForVisit(branch, "2026-12-23", "19:00", checked)).toEqual([]);
  for (const date of ["2026-12-24", "2026-12-25", "2027-01-06"]) {
    expect(offerSlots(branch, date, checked)).toEqual([]);
  }
});

it("shows the Salmon Leap’s separate breakfast drinks without promising a disputed discount", () => {
  const branch = pub("venue-uk-w117006157");
  const checked = Date.parse("2026-12-19T19:00:00Z");
  expect(slotsForVisit(branch, "2026-12-20", "08:59", checked)).toEqual([]);
  const breakfast = slotsForVisit(branch, "2026-12-20", "09:00", checked);
  expect(breakfast).toHaveLength(1);
  expect(breakfast[0]?.terms).toContain("fresh fruit juice £1.80");
  expect(JSON.stringify(branch)).not.toContain("£6.50");
  expect(slotsForVisit(branch, "2026-12-20", "11:00", checked)).toEqual([]);
  expect(slotsForVisit(branch, "2027-01-02", "08:30", checked)).toHaveLength(1);
});

it("ends the Renegade Urban Winery pint price at 7pm and respects holiday closures", () => {
  const venue = pub("venue-1t06ral");
  const read = Date.parse("2026-12-19T20:00:00Z");
  expect(slotsForVisit(venue, "2026-12-22", "16:59", read)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-22", "17:00", read)[0]?.title).toBe("Pints for £5 and selected wines for £7");
  expect(slotsForVisit(venue, "2026-12-22", "19:00", read)).toEqual([]);
  expect(offerSlots(venue, "2026-12-25", read)).toEqual([]);
});

it("shows the Duke's daily tap prices after the cocktail discount ends without assuming pints", () => {
  const venue = pub("venue-uk-w460017808");
  const before = dayDealsForVisit(venue, "2026-12-21", Date.parse("2026-12-21T16:59:00Z"));
  const after = dayDealsForVisit(venue, "2026-12-21", Date.parse("2026-12-21T17:00:00Z"));
  expect(before.map((item) => item.title)).toContain("Half-price cocktails");
  expect(after).toMatchObject([{
    title: "Carlsberg or Thwaites Smooth for £2.50",
    terms: expect.stringContaining("does not specify the serving size"),
  }]);
  expect(offerSlots(venue, "2026-12-21", Date.parse("2026-12-21T09:00:00Z"))).toEqual([]);
});

it("keeps the Icklesham curry and steak offers on different days", () => {
  const venue = pub("venue-uk-w1202496302");
  const read = Date.parse("2026-12-19T20:00:00Z");
  expect(slotsForVisit(venue, "2026-12-23", "12:00", read)[0]?.title).toContain("curry and a drink for £15");
  expect(slotsForVisit(venue, "2027-01-02", "19:29", read)[0]?.title).toContain("carafe of wine from £25");
  expect(slotsForVisit(venue, "2027-01-02", "19:30", read)).toEqual([]);
});

it("separates the Swan's 6pm cutoff from the two matching cocktails offer", () => {
  const swan = pub("venue-uk-n993679598");
  const before = Date.parse("2026-12-21T17:59:00Z");
  const end = Date.parse("2026-12-21T18:00:00Z");
  expect(dayDealsForVisit(swan, "2026-12-21", before).map((d) => d.title)).toContain("Early Bird · selected drinks for £5");
  expect(dayDealsForVisit(swan, "2026-12-21", end).map((d) => d.title)).toEqual(["Two matching cocktails for £12"]);
  expect(offerSlots(swan, "2026-12-21", before)).toEqual([]);
});

it("shows only the Christmas menu on 25 December and restores the Great Bowden breakfast in January", () => {
  const shoulder = pub("venue-uk-n248894138");
  const read = Date.parse("2026-12-19T20:00:00Z");
  expect(offerSlots(shoulder, "2026-12-25", read)).toEqual([]);
  expect(dayDealsForVisit(shoulder, "2026-12-25", read)[0]?.title).toContain("Christmas Day menu with coffee");
  expect(offerSlots(shoulder, "2026-12-26", read)).toEqual([]);
  expect(slotsForVisit(shoulder, "2027-01-02", "10:00", read)[0]?.title).toContain("mug of coffee or tea for £2");
  expect(slotsForVisit(shoulder, "2027-01-02", "16:00", read)).toEqual([]);
});

it("keeps the two confirmed Clapham drinks specials off Saturday", () => {
  const simmons = pub("venue-uk-n1986533830");
  const read = Date.parse("2026-12-19T20:00:00Z");
  expect(dayDealsForVisit(simmons, "2026-12-21", read)[0]?.title).toBe("Two-for-one Margaritas");
  expect(dayDealsForVisit(simmons, "2026-12-22", read)[0]?.title).toBe("Cocktail teapots for £18");
  expect(dayDealsForVisit(simmons, "2027-01-02", read)).toEqual([]);
});

it("respects the Vine's own Cheltenham hours without using the Swan's earlier cutoff", () => {
  const vine = pub("venue-uk-w166106666");
  const read = Date.parse("2026-12-19T21:00:00Z");
  expect(slotsForVisit(vine, "2026-12-21", "16:59", read)).toEqual([]);
  expect(slotsForVisit(vine, "2026-12-21", "18:29", read)[0]?.terms).toContain("local cask ale");
  expect(slotsForVisit(vine, "2026-12-21", "18:30", read)).toEqual([]);
  expect(slotsForVisit(vine, "2027-01-02", "17:30", read)).toEqual([]);
});

it("ends Mezzanine at midnight on Christmas Eve and carries a regular session into January", () => {
  const venue = pub("venue-1vezfyr");
  const read = Date.parse("2026-12-19T21:00:00Z");
  expect(offerSlots(venue, "2026-12-23", read)[0]?.end).toBe("00:00");
  expect(offerSlots(venue, "2026-12-23", read)[0]?.terms).not.toMatch(/until 1am/i);
  expect(slotsForVisit(venue, "2026-12-24", "00:15", read)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-07", "00:59", read)[0]?.date).toBe("2027-01-06");
  expect(slotsForVisit(venue, "2027-01-07", "01:00", read)).toEqual([]);
});

it("keeps both Nelson Butt lunch offers distinct and stops them at 2pm", () => {
  const venue = pub("venue-uk-n757034722");
  const read = Date.parse("2026-12-19T21:00:00Z");
  const lunch = slotsForVisit(venue, "2026-12-23", "12:00", read);
  expect(new Set(lunch.map(offerSlotKey)).size).toBe(2);
  expect(lunch.map((item) => item.title)).toContain("Lunch menu · hot drinks for £2 each");
  expect(slotsForVisit(venue, "2026-12-23", "14:00", read)).toEqual([]);
});

it("separates The Little Beech’s daily discounts from its £2 Wednesday pints", () => {
  const venue = pub("venue-uk-n338352853");
  const now = Date.parse("2026-12-19T21:00:00Z");
  const wednesday = "2026-12-23";
  expect(venue.area).toBe("Blackheath, Rowley Regis");
  expect(slotsForVisit(venue, wednesday, "11:59", now)).toEqual([]);
  const [daily] = slotsForVisit(venue, wednesday, "12:00", now);
  expect(daily?.title).toContain("Daytime");
  expect(daily?.title).not.toContain("£2");
  expect(slotsForVisit(venue, wednesday, "18:00", now)).toEqual([]);
  expect(dayDealsForVisit(venue, wednesday, now)[0]?.title).toContain("£2");
  expect(dayDealsForVisit(venue, "2026-12-22", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-25", now)).toEqual([]);
});

it("observes the Bird in Hand closure through 29 December", () => {
  const venue = pub("venue-uk-w1248826638");
  const now = Date.parse("2026-12-19T21:00:00Z");
  expect(offerSlots(venue, "2026-12-29", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-30", "17:00", now)[0]?.title).toContain("Two cocktails");
});

it("keeps the York Cask Club on Monday and Tuesday without making up serving hours", () => {
  const venue = pub("venue-uk-n27393945");
  const read = Date.parse("2026-12-19T21:30:00Z");
  for (const date of ["2026-12-21", "2026-12-22"]) {
    const [cask] = dayDealsForVisit(venue, date, read);
    expect(cask?.title).toContain("£3.95");
    expect(cask?.terms).toContain("Selected cask ales");
    expect(offerSlots(venue, date, read)).toEqual([]);
  }
  for (const date of ["2026-12-20", "2026-12-23", "2026-12-28"]) {
    expect(dayDealsForVisit(venue, date, read)).toEqual([]);
  }
});

it("respects the Gold Cup split service, table limit, Sunday start and bank holiday", () => {
  const venue = pub("venue-uk-n269717718");
  const read = Date.parse("2026-12-19T21:30:00Z");
  const drink = (date: string, clock: string) => slotsForVisit(venue, date, clock, read);
  expect(drink("2026-12-21", "12:30")).toEqual([]);
  expect(drink("2026-12-22", "13:59")[0]?.terms).toContain("up to ten");
  expect(drink("2026-12-22", "14:00")).toEqual([]);
  expect(drink("2026-12-22", "17:29")).toEqual([]);
  expect(drink("2026-12-22", "17:30")[0]?.title).toContain("£3.75");
  expect(drink("2026-12-22", "20:30")).toEqual([]);
  expect(drink("2026-12-20", "14:59")).toEqual([]);
  expect(drink("2026-12-20", "15:00")[0]?.terms).toContain("£8.25");
  expect(drink("2026-12-28", "18:00")).toEqual([]);
});

it("keeps the Friday cocktail offer off a timed calendar when the opening hours disagree", () => {
  const venue = pub("venue-uk-w685838847");
  const read = Date.parse("2026-12-19T21:30:00Z");
  const friday = "2027-01-08";
  const notice = dayDealsForVisit(venue, friday, read);
  expect(notice).toHaveLength(2);
  expect(notice.find((day) => day.title.includes("cocktails"))?.terms).toContain("3pm opening");
  expect(notice.find((day) => day.title.includes("steak boards"))?.terms).toContain("£85");
  expect(offerSlots(venue, friday, read).map((item) => item.title)).toEqual(["Tipsy Tapas from £39.95 per person"]);
  expect(slotsForVisit(venue, friday, "17:00", read)).toEqual([]);
});

it("keeps the Corner House Tuesday drinks at £5 without guessing an end time", () => {
  const venue = pub("venue-uk-w978877580");
  const read = Date.parse("2026-12-19T22:10:00Z");
  const [deal] = dayDealsForVisit(venue, "2026-12-22", read);
  expect(deal?.title).toContain("£5");
  expect(deal?.terms).toContain("From 4pm");
  expect(deal?.terms).toContain("glass of house wine");
  expect(offerSlots(venue, "2026-12-22", read)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-23", read)).toEqual([]);
});

it("shows both Bournemouth happy hours without overwriting the existing calendar link", () => {
  const venue = pub("venue-uk-n13541185788");
  const read = Date.parse("2026-12-19T22:10:00Z");
  const sunday = "2026-12-20";
  const starts = slotsForVisit(venue, sunday, "17:00", read);
  expect(starts.map((slot) => slot.title)).toEqual(["A beer and a cocktail for £10", "Two Aperol Spritz for £10"]);
  expect(new Set(starts.map(offerSlotKey)).size).toBe(2);
  expect(starts[1]?.source).toBe("https://www.eighteentwelve.co.uk/cocktail-menu");
  expect(slotsForVisit(venue, sunday, "19:00", read)).toEqual([]);
  expect(offerSlots(venue, "2026-12-21", read)).toEqual([]);
  expect(offerSlots(venue, "2026-12-27", read)).toEqual([]);
});

it("separates the £5 Pews drinks from its weekday loyalty discount after December", () => {
  const venue = pub("venue-uk-n253848719");
  const read = Date.parse("2026-12-19T22:10:00Z");
  expect(offerSlots(venue, "2026-12-22", read)).toEqual([]);
  const saturday = slotsForVisit(venue, "2027-01-09", "18:59", read);
  expect(saturday).toHaveLength(1);
  expect(saturday[0]?.terms).toContain("175ml house wine");
  const weekday = slotsForVisit(venue, "2027-01-06", "17:00", read);
  expect(new Set(weekday.map(offerSlotKey)).size).toBe(2);
  expect(weekday.map((item) => item.title)).toContain("20% off drinks with a Pews loyalty card");
  expect(slotsForVisit(venue, "2027-01-06", "19:00", read)).toEqual([]);
});

it("keeps Cardiff's non-alcoholic pair available during the alcoholic cocktail blackout", () => {
  const venue = pub("venue-uk-n244002338");
  const read = Date.parse("2026-12-19T22:34:00Z");
  const titles = (date: string) => dayDealsForVisit(venue, date, read).map((deal) => deal.title);
  for (const date of ["2026-12-21", "2026-12-23", "2026-12-30"]) {
    expect(titles(date)).toEqual(["Two alcohol-free cocktails for £8"]);
  }
  expect(titles("2026-12-25")).toEqual([]);
  expect(titles("2027-01-08")).toEqual([
    "Two alcohol-free cocktails for £8", "Two cocktails for £16", "Sparkling Fridays with 30% off",
  ]);
  expect(dayDealsForVisit(venue, "2027-01-08", read)[2]?.terms).toContain("Rewards app");
  expect(offerSlots(venue, "2027-01-08", read)).toEqual([]);
});

it("separates the Barrel Project's Thursday pints from Friday's unspecified beer measures", () => {
  const venue = pub("venue-uk-n7398105829");
  const read = Date.parse("2026-12-19T22:34:00Z");
  expect(dayDealsForVisit(venue, "2027-01-07", read)[0]?.title).toBe("Thursday frozen cocktails for £5");
  expect(offerSlots(venue, "2027-01-07", read).map((slot) => slot.title)).toEqual(["£5 London Beer Factory pints"]);
  const friday = (time: string) => slotsForVisit(venue, "2027-01-08", time, read);
  expect(friday("12:59")).toEqual([]);
  expect(friday("13:00")[0]?.title).toBe("Friday beers and frozen cocktails for £5");
  expect(friday("18:59")[0]?.terms).toContain("measures");
  expect(friday("19:00")).toEqual([]);
});

it("keeps all three Leeds brunch sittings bookable separately and leaves the gaps empty", () => {
  const venue = pub("venue-uk-n2792440717");
  const read = Date.parse("2026-12-19T22:34:00Z");
  const saturday = "2027-01-09";
  const slots = offerSlots(venue, saturday, read);
  expect(slots.map((s) => [s.start, s.end])).toEqual([
    ["14:30", "16:00"], ["17:00", "18:30"], ["19:30", "21:00"],
  ]);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(3);
  expect(slotsForVisit(venue, saturday, "18:30", read)).toEqual([]);
});

it("keeps pints out of Belfast's £4 offer and the Saturday booking out of midweek", () => {
  const venue = pub("venue-uk-w450903707");
  const read = Date.parse("2026-12-19T22:34:00Z");
  expect(slotsForVisit(venue, "2026-12-22", "19:00", read)[0]?.terms).toContain("Pints are excluded");
  expect(slotsForVisit(venue, "2026-12-22", "21:00", read)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-02", "14:00", read)[0]?.title).toContain("£40 per person");
});

it("keeps the three Carlsberg promotions at the quoted pub and out of timed slots", () => {
  const read = Date.parse("2026-12-19T22:48:00Z");
  const sunday = "2026-12-20";
  for (const [id, amount] of [
    ["venue-uk-w256208206", "£3.99"], ["venue-uk-w368349253", "£3.49"], ["venue-uk-w632849216", "£2.49"],
  ] as const) {
    const venue = pub(id);
    const [deal] = dayDealsForVisit(venue, sunday, read);
    expect(deal?.title).toBe(`Carlsberg ${amount} and Madri Excepcional £4.99 a pint`);
    expect(deal?.terms).toContain("UK residents aged 18+");
    expect(deal?.terms).toContain("till");
    expect(offerSlots(venue, sunday, read)).toEqual([]);
    expect(dayDealsForVisit(venue, "2026-12-25", read)).toEqual([]);
  }
});

it("keeps the weekday bottle pair, Wednesday wine and Friday prosecco on their own days", () => {
  const venue = pub("venue-bhm-mv89rv");
  const read = Date.parse("2026-12-19T22:48:00Z");
  const drinks = (date: string) => dayDealsForVisit(venue, date, read);
  const pair = "Two selected alcohol-free bottles for £6";
  expect(drinks("2026-12-21").map((d) => d.title)).toEqual([pair]);
  expect(drinks("2026-12-23").map((d) => d.title)).toEqual(["Wine Wednesday for £7.99 a bottle", pair]);
  expect(drinks("2027-01-08").map((d) => d.title)).toEqual(["Fizzy Friday for £11 a bottle", pair]);
  expect(drinks("2027-01-09")).toEqual([]);
  expect(drinks("2026-12-21")[0]?.terms).toContain("Guinness 0% is excluded");
  expect(drinks("2026-12-21")[0]?.source).toMatch(/hunters-moon\/drink-highlights\/alcohol-free$/);
});

it("keeps the Scottish branch on its published alcohol-free offer only", () => {
  const venue = pub("venue-uk-w614603182");
  const read = Date.parse("2026-12-19T22:48:00Z");
  for (const date of ["2026-12-23", "2027-01-08"]) {
    const deals = dayDealsForVisit(venue, date, read);
    expect(deals.map((deal) => deal.title)).toEqual(["Two selected alcohol-free bottles for £6"]);
    expect(deals[0]?.source).toMatch(/oystercatcher\/drink-highlights\/alcohol-free$/);
  }
  expect(dayDealsForVisit(venue, "2026-12-20", read)).toEqual([]);
});

it("does not copy the regular Wednesday meal price to Keswick or add Friday fizz at the Lonsdale", () => {
  const read = Date.parse("2026-12-19T23:05:00Z");
  const keswick = pub("venue-uk-w1419279588");
  const lonsdale = pub("venue-uk-w366302841");
  const wednesday = "2026-12-23";
  const friday = "2027-01-08";
  expect(dayDealsForVisit(keswick, wednesday, read)[0]?.title).toBe("Wednesday burger and pint for £11.95");
  expect(dayDealsForVisit(lonsdale, wednesday, read)[0]?.title).toBe("Wednesday burger and pint for £9.95");
  expect(dayDealsForVisit(keswick, friday, read)[0]?.title).toBe("Friday fizz for £12.99 a bottle");
  expect(dayDealsForVisit(lonsdale, friday, read)).toEqual([]);
  expect(offerSlots(keswick, wednesday, read)).toEqual([]);
});

it("keeps the Warren Lodge offer at its own price without making up a time", () => {
  const venue = pub("venue-uk-n4962830867");
  const read = Date.parse("2026-12-19T23:05:00Z");
  const day = "2026-12-21";
  const [deal] = dayDealsForVisit(venue, day, read);
  expect(deal?.title).toBe("Carlsberg £2.49 and Madri Excepcional £4.99 a pint");
  expect(deal?.source).toBe(venue.source);
  expect(offerSlots(venue, day, read)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-25", read)).toEqual([]);
});
