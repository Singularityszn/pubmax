import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { specialOfferEntries } from "@/lib/branchSpecialOffers";

const now = Date.parse("2026-12-20T00:00:00Z");

function pub(id: string) {
  const list = publishedOffers.filter((offer) => offer.venueId === id);
  expect(list).toHaveLength(1);
  return list[0]!;
}

it("keeps branch-specific Friday prices and only schedules the bundles that have a day", () => {
  const shots = "Four Jägerbombs or four Baby Guinness shots for £15";
  const friday = (id: string) => dayDealsForVisit(pub(id), "2027-01-08", now).map((deal) => deal.title);
  const cards = new Map(specialOfferEntries);
  const mops = "venue-uk-w168610542";
  const cricketers = "venue-uk-w228113389";
  expect(friday(mops)).toContain("Friday Prosecco for £18.95 a bottle");
  expect(friday(cricketers)).toContain("Friday Prosecco for £18.25 a bottle");
  expect(friday(cricketers)).toContain(shots);
  expect(friday(mops)).not.toContain(shots);
  expect(cards.get(mops)?.offers.map((offer) => offer.title)).toContain(shots);
  expect(offerSlots(pub(mops), "2027-01-08", now)).toEqual([]);
});

it("keeps the original lunch evidence when Fox & Grapes adds a takeaway discount", () => {
  const fox = pub("venue-uk-w132319163");
  const date = "2027-01-12";
  expect(slotsForVisit(fox, date, "12:00", now)).toMatchObject([{
    title: "Lunch with half a pint of soft drink for £10",
    checkedAt: "2026-12-19T18:50:56.286Z",
    source: expect.stringContaining("pubwatchuk.co.uk/"),
  }]);
  expect(slotsForVisit(fox, date, "14:00", now)).toEqual([]);
  expect(dayDealsForVisit(fox, date, now)).toMatchObject([{
    title: "30% off takeaway bottles and cans", source: "https://www.castlerockbrewery.co.uk/pubs/fox-grapes/",
  }]);
});

it("observes the special Sunday closure, regular Monday closure and app conditions", () => {
  const barley = pub("venue-uk-n1263298454");
  const news = pub("venue-uk-w133569646");
  expect(dayDealsForVisit(barley, "2026-12-27", now)).toEqual([]);
  expect(dayDealsForVisit(news, "2027-01-11", now)).toEqual([]);
  const sunday = dayDealsForVisit(news, "2027-01-10", now);
  expect(sunday.find(({ title }) => title.includes("to drink in"))?.terms).toContain("Castle Rock app required");
  expect(sunday.find(({ title }) => title.includes("takeaway"))?.terms).toContain("Takeaway only");
});

it("ends the Monday curry at nine and the chaat at five without timing the Tuesday burger", () => {
  const bread = pub("venue-uk-w350473503");
  const keans = pub("venue-uk-w209158681");
  expect(slotsForVisit(bread, "2027-01-11", "18:00", now)).toMatchObject([{ title: "Curry and a drink for £14.95" }]);
  expect(slotsForVisit(bread, "2027-01-11", "21:00", now)).toEqual([]);
  expect(slotsForVisit(keans, "2027-01-12", "12:30", now)).toMatchObject([{ title: "Chaat and a drink for £10" }]);
  expect(slotsForVisit(keans, "2027-01-12", "17:00", now)).toEqual([]);
  const burger = dayDealsForVisit(keans, "2027-01-12", now).find(({ title }) => title.includes("Pau burger"));
  expect(burger?.terms).toContain("Tuesday from 5pm");
});
