import { expect, it } from "vitest";
import { dayDealChosen, dayDealsForVisit, offerDate, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { matchesOfferFilter } from "@/lib/offerFacts";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T13:00:00Z");
function pub(id: string) {
  return publishedOffers.find((offer) => offer.venueId === "venue-uk-" + id)!;
}

it("keeps the Portcullis weekend prices separate from the untimed children's menu", () => {
  const venue = pub("n4103921025");
  expect(venue).toMatchObject({
    name: "The Portcullis", town: "Arbroath", source: "https://portcullis-arbroath.co.uk/menu/breakfast/",
    address: "6 Conon Terrace, Arbroath, DD11 5AP",
  });
  const morning = Date.parse("2027-01-04T09:00:00Z");
  for (const day of ["09", "10"]) {
    const date = "2027-01-" + day;
    expect(slotsForVisit(venue, date, "09:59", morning)).toEqual([]);
    const first = slotsForVisit(venue, date, "10:00", morning);
    expect(first).toHaveLength(1);
    expect(first[0]?.title).toContain("from £2");
    for (const amount of ["£2.10", "£2.50", "£3", "£3.20"]) expect(first[0]?.terms).toContain(amount);
    expect(slotsForVisit(venue, date, "11:59", morning)).toEqual(first);
    expect(slotsForVisit(venue, date, "12:00", morning)).toEqual([]);
    expect(first[0]?.pintDeal).toBeUndefined();
  }
  expect(offerSlots(venue, "2027-01-08", morning)).toEqual([]);
  expect(offerSlots(venue, "2027-01-30", morning)).toEqual([]);
  expect(untimedBranchOffers(venue.venueId)?.deals[0]?.title).toContain("£5.95");
});

it("shows The Lemon Tree's cocktail pair only during weekday happy hour", () => {
  const pub = publishedOffers.find((offer) => offer.venueId === "venue-11iolkd")!;
  expect(pub).toMatchObject({
    name: "The Lemon Tree", area: "Covent Garden", source: "https://www.lemontreecoventgarden.com/cocktails",
  });
  const checked = Date.parse("2026-12-29T12:00:00Z");
  for (const date of ["2026-12-29", "2026-12-30", "2027-01-04", "2027-01-07", "2027-01-08"]) {
    const at = (time: string) => slotsForVisit(pub, date, time, checked);
    expect(at("16:59")).toEqual([]);
    const first = at("17:00");
    expect(first).toHaveLength(1);
    expect(first[0]?.title).toContain("Two cocktails for £9.95");
    expect(first[0]?.terms).toContain("£7.95 each");
    expect(matchesOfferFilter(first[0]!, "happyHour")).toBe(true);
    expect(matchesOfferFilter(first[0]!, "twoForOne")).toBe(false);
    expect(matchesOfferFilter(first[0]!, "pintDeal")).toBe(false);
    expect(at("19:29")).toEqual(first);
    expect(at("19:30")).toEqual([]);
  }
  for (const date of ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-28"]) {
    expect(offerSlots(pub, date, checked)).toEqual([]);
  }
});

it("keeps the £2 pint days in Syston and Durham out of timed sessions", () => {
  const syston = pub("n353088648");
  const durham = publishedOffers.find((offer) => offer.venueId === "venue-dur-f57aer")!;
  expect(syston).toMatchObject({ name: "Dog and Gun", area: "Syston" });
  expect(durham).toMatchObject({ name: "Queen's Head", town: "Durham" });
  const wednesday = "2027-01-06";
  const before = Date.parse("2027-01-06T15:59:00Z");
  const cutoff = Date.parse("2027-01-06T16:00:00Z");
  for (const venue of [syston, durham]) {
    expect(offerSlots(venue, wednesday, before)).toEqual([]);
    expect(dayDealsForVisit(venue, wednesday, before)).toMatchObject([{ title: expect.stringContaining("£2") }]);
  }
  const [deal] = dayDealsForVisit(syston, wednesday, cutoff);
  expect(deal?.terms).toContain("Murphy's");
  expect(dayDealsForVisit(syston, "2027-01-07", before)).toEqual([]);
  const [wednesdayDeal] = dayDealsForVisit(durham, wednesday, before);
  expect(wednesdayDeal?.terms).toContain("10%");
  expect(matchesOfferFilter(deal!, "happyHour")).toBe(false);
  expect(matchesOfferFilter(wednesdayDeal!, "happyHour")).toBe(true);
  expect(dayDealChosen(wednesdayDeal!, "2027-01-06:Selected pints for £2 until 4pm")).toBe(true);
  expect(dayDealsForVisit(durham, wednesday, cutoff)).toEqual([]);
  expect(dayDealsForVisit(durham, "2027-01-07", before)).toHaveLength(1);
  expect(dayDealsForVisit(durham, "2027-01-08", before)).toEqual([]);
});

it("keeps the Piddle Inn's £2 happy hour off the full pint filter", () => {
  const venue = pub("n5441363842");
  expect(venue).toMatchObject({ name: "The Piddle Inn", area: "Piddletrenthide" });
  const checked = Date.parse("2027-01-05T12:00:00Z");
  const at = (time: string) => slotsForVisit(venue, "2027-01-05", time, checked);
  expect(at("16:59")).toEqual([]);
  const [slot] = at("17:00");
  expect(slot?.title).toContain("£2");
  expect(slot?.terms).toContain("Pint assumed for beer and cider");
  expect(slot?.terms).toContain("£2.50");
  expect(matchesOfferFilter(slot!, "happyHour")).toBe(true);
  expect(matchesOfferFilter(slot!, "pintDeal")).toBe(false);
  expect(at("17:59")).toEqual([slot]);
  expect(at("18:00")).toEqual([]);
  expect(offerSlots(venue, "2027-01-09", checked)).toEqual([]);
});

it("keeps the Old Inn's beer measures and garden condition together", () => {
  const venue = pub("w259701793");
  expect(venue).toMatchObject({ name: "The Old Inn", town: "Taunton" });
  const [slot] = slotsForVisit(venue, "2027-01-04", "16:30", Date.parse("2027-01-04T16:00:00Z"));
  expect(slot?.title).toContain("bottled beers for £3.50");
  expect(slot?.terms).toContain("garden");
  expect(slot?.terms).toContain("Pint assumed for draught beer");
  expect(matchesOfferFilter(slot!, "pintDeal")).toBe(false);
});

it("distinguishes a £4.50 schooner from an explicitly priced pint", () => {
  const date = "2027-01-05";
  const checked = Date.parse("2027-01-05T10:00:00Z");
  const greenMan = pub("w226743215");
  const pavillion = pub("n659512226");
  expect(greenMan).toMatchObject({ name: "The Green Man", area: "Edgware Road" });
  expect(pavillion).toMatchObject({ name: "The Pavillion", area: "Sydenham" });
  const [schooner] = slotsForVisit(greenMan, date, "13:00", checked);
  const [pint] = slotsForVisit(pavillion, date, "13:00", checked);
  expect(schooner?.terms).toContain("two thirds of a pint");
  expect(matchesOfferFilter(schooner!, "pintDeal")).toBe(false);
  expect(pint?.title).toContain("£3.10 a pint");
  expect(matchesOfferFilter(pint!, "pintDeal")).toBe(true);
});

it("shows Kelu aperitivo only during its public bar hours", () => {
  const venue = pub("n14313523880");
  expect(venue).toMatchObject({
    name: "Kelu", town: "Sheffield", source: "https://www.kelu.co.uk/",
    title: "Aperitivo cocktails for £7",
  });
  const checked = Date.parse("2027-01-04T12:00:00Z");
  for (const date of ["2026-12-31", "2027-01-01", "2027-01-06", "2027-01-10"]) {
    expect(offerSlots(venue, date, Date.parse("2026-12-28T10:00:00Z"))).toEqual([]);
  }
  for (const [day, from, last, to] of [
    ["07", "17:00", "20:59", "21:00"],
    ["08", "17:00", "18:59", "19:00"],
    ["09", "14:00", "16:59", "17:00"],
  ] as const) {
    const date = "2027-01-" + day;
    const slots = slotsForVisit(venue, date, from, checked);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.terms).toContain("Sardinian snacks");
    expect(slots[0]?.pintDeal).toBeUndefined();
    expect(slotsForVisit(venue, date, last, checked)).toEqual(slots);
    expect(slotsForVisit(venue, date, to, checked)).toEqual([]);
  }
  expect(offerSlots(venue, "2027-01-28", checked)).toEqual([]);
  expect(offerSlots(venue, "2027-01-28", Date.parse("2027-01-28T17:00:00Z"))).toEqual([]);
});

it("moves the Little Beech schedule and its separate deal to the confirmed building only", () => {
  expect(pub("n338352853")).toBeUndefined();
  expect(untimedDealVenueIds).not.toContain("venue-uk-n338352853");
  expect(untimedBranchOffers("venue-uk-n338352853")).toBeUndefined();
  expect(pub("w579339626")).toMatchObject({
    name: "The Little Beech", lat: 52.47492, lng: -2.0404, source: "https://beechtreeinn.co.uk/",
    checkedAt: "2026-12-19T20:41:36.437Z",
  });
  expect(untimedBranchOffers("venue-uk-w579339626")?.source).toBe("https://beechtreeinn.co.uk/");
  expect(pub("n14307698829")?.source).toBe("https://www.therisingse1.com/");
});

it("keeps former offers off new operators and locations without a confirmed successor", () => {
  for (const id of ["n4516764294", "w135794570", "w193375861"]) {
    expect(pub(id)).toBeUndefined();
    expect(untimedBranchOffers("venue-uk-" + id)).toBeUndefined();
  }
});

it("lists each pub once and gives simultaneous offers different calendar keys", () => {
  const ids = publishedOffers.map((offer) => offer.venueId);
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  const dates = Array.from({ length: 31 }, (_, offset) => offerDate(now, offset));
  const clashes = publishedOffers.flatMap((offer) => dates.flatMap((date) => {
    const keys = offerSlots(offer, date, now).map(offerSlotKey);
    return keys.filter((key, index) => keys.indexOf(key) !== index).map((key) => `${offer.venueId} ${date} ${key}`);
  }));
  expect(clashes).toEqual([]);
});

it("replaces regular deals on the specific date and honours the cutoff and the original check", () => {
  const venue = pub("w673173603");
  const date = "2026-12-31";
  const withWeekly = {
    ...venue,
    dayDeals: [{ days: [4], title: "Regular Thursday" }],
    dayExceptions: { [date]: [{ title: "Holiday only", until: "19:00" }] },
  };
  expect(dayDealsForVisit(withWeekly, date, Date.parse(venue.checkedAt) - 1)).toEqual([]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T18:59Z")).map(x => x.title)).toEqual(["Holiday only"]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T19:00Z"))).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, exceptions: {}, dayExceptions: { [date]: [] } }, date, now)).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, endDate: "2026-12-30" }, date, now)).toEqual([]);
});

it("keeps all three King's Cross drinks inside the same January happy hour", () => {
  const venue = pub("n12855041571");
  const checked = Date.parse("2026-12-27T12:00Z");
  for (const date of ["2026-12-29", "2026-12-30", "2027-01-03", "2027-01-04"]) {
    expect(dayDealsForVisit(venue, date, checked)).toEqual([]);
    const slots = offerSlots(venue, date, checked);
    if (date === "2027-01-04") {
      expect(slots.map(slot => slot.title).sort()).toEqual(["Bottle of Prosecco for £25", "Selected spritzes for £7", "£4 pints of Amstel"]);
      for (const slot of slots) expect(slot).toMatchObject({ start: "15:00", end: "19:00" });
    } else expect(slots).toEqual([]);
  }
});

it("limits the fixed brunch booking and Friday fizz to their advertised times", () => {
  const at = Date.parse("2026-12-27T09:00:00Z");
  const brunch = pub("n26953352");
  const fizz = pub("w58301389");
  expect(brunch).toBeDefined();
  expect(fizz).toBeDefined();
  // A noon booking cannot be advertised as a walk-in happy hour at 1pm.
  expect(offerSlots(brunch, "2026-12-27", at)).toEqual([]);
  expect(dayDealsForVisit(brunch, "2026-12-27", at)).toMatchObject([
    { title: expect.stringContaining("£30"), terms: expect.stringContaining("book") },
  ]);
  expect(dayDealsForVisit(brunch, "2026-12-27", Date.parse("2026-12-27T12:00:00Z"))).toEqual([]);
  expect(dayDealsForVisit(brunch, "2026-12-29", at)).toEqual([]);
  expect(offerSlots(fizz, "2027-01-01", at)).toEqual([]);
  expect(offerSlots(fizz, "2027-01-08", at)).toMatchObject([
    { start: "18:00", end: "20:00", title: expect.stringContaining("bottle") },
  ]);
  expect(offerSlots(fizz, "2027-01-09", at)).toEqual([]);
});

it("keeps entry conditions separate and never prices a meal from an upgrade", async () => {
  const { offerFacts } = await import("@/lib/offerFacts");
  const deal = offerFacts({ title: "Burger and a pint for £12", terms: "Walk-ins welcome. Bookings for eight or more require a deposit." });
  expect(deal).toMatchObject({ meal: true, walkIn: true, deposit: true, minimum: null, total: 1200 });
  expect(offerFacts({ title: "Free entry", terms: "No deposit. No walk-ins." })).toMatchObject({ walkIn: false, deposit: false, minimum: null });
  expect(offerFacts({ title: "Lunch", terms: "No minimum spend." }).minimum).toBe(false);
  expect(offerFacts({ title: "Lunch", terms: "Booked tables may have a minimum spend." }).minimum).toBeNull();
  expect(offerFacts({ title: "Lunch", terms: "Minimum spend of £50 per table." }).minimum).toBe(true);
  expect(offerFacts({ title: "Lunch", terms: "A deposit may apply." }).deposit).toBeNull();
  expect(offerFacts({ title: "Burger and a drink from £13", terms: "Pint upgrade £2 extra." }).total).toBeNull();
});

it("keeps conditional drink offers separate from alcohol-free drinks, food and ordinary prices", () => {
  const matches = (title: string, filter = "freeDrink") => matchesOfferFilter({ title, terms: "" }, filter);
  expect(matches("Free pint with any pie")).toBe(true);
  expect(matches("A free pint for open mic performers")).toBe(true);
  expect(matches("Members get their ninth draught pint free")).toBe(true);
  for (const title of ["Two alcohol-free cocktails for £10", "Free pintxo with a glass of wine",
    "Free entry and £4 pints", "No free drinks", "Free drink upgrade", "Alcohol free beer"]) {
    expect(matches(title)).toBe(false);
  }
  expect(matches("Two-for-one cocktails", "twoForOne")).toBe(true);
  expect(matches("Two for one pizzas and full-price drinks", "twoForOne")).toBe(false);
  expect(matches("Two cocktails for £12", "twoForOne")).toBe(false);
  expect(matches("Burger and a pint for £12", "pintDeal")).toBe(false);
});
