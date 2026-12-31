import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";
import { offerPackOf } from "@/lib/offerPackAddress";
import { mapDrinkPubs, offerPacks } from "@/lib/publishedOfferPacks";
import { publishedOffers } from "@/lib/publishedOffers";

const checked = Date.parse("2027-01-18T11:00:00Z");
const offers = publishedOffers.filter((offer) => offer.source.endsWith("/burns-night") &&
  offer.source.startsWith("https://www.belhaven.co.uk/pubs/"));

it("publishes each Scottish main and drink price only at the participating pub", () => {
  expect(offers).toHaveLength(61);
  expect(new Set(offers.map((offer) => offer.venueId)).size).toBe(61);
  expect(new Set(offers.map((offer) => offer.source)).size).toBe(61);
  const packs = offerPacks();
  const liveIds = new Set(mapDrinkPubs().map((offer) => offer.venueId));
  for (const pub of offers) {
    expect(publishedOffers.filter((offer) => offer.venueId === pub.venueId)).toHaveLength(1);
    expect(packs[offerPackOf(pub.venueId)]![pub.venueId]?.pub).toEqual(pub);
    expect(liveIds.has(pub.venueId)).toBe(false);
    expect(pub.terms).toContain("Extras cost more");
    expect(pub.terms).toContain("haggis or vegetarian haggis with swede and tatties");
    expect(pub.terms).toContain("Only pubs whose licence allows the offer can take part.");
    expect(pub.terms).toContain("25 ml or 35 ml by pub");
    expect(pub.terms).toContain("Cannot be combined with other offers, promotions or discounts.");
    expect(pub.title).toMatch(/^Burns Night main and drink for £\d+\.\d{2}$/);
    for (let d = 18; d <= 26; d++) {
      const date = `2027-01-${d}`;
      const daily = dayDealsForVisit(pub, date, checked);
      expect(daily).toHaveLength(d >= 19 && d <= 25 ? 1 : 0);
      expect(offerSlots(pub, date, checked)).toEqual([]);
      if (daily.length) {
        expect(daily[0]).toMatchObject({ title: pub.title, terms: pub.terms, source: pub.source });
        expect(dayDealsForVisit(pub, date, Date.parse(pub.checkedAt) - 1)).toEqual([]);
      }
    }
    expect(dayDealsForVisit(pub, "2027-02-01", checked)).toEqual([]);
  }
});

it.each([
  ["venue-uk-w238186312", "aberdeen/holburn-bar", "10.99"],
  ["venue-uk-n293879412", "angus/old-bank-bar", "12.99"],
  ["venue-uk-n11358362474", "fife/greyfriars-hotel", "17.95"],
  ["venue-glw-nyfsm3", "glasgow/beechwood", "10.99"],
])("keeps the printed meal price on the public route for %s", (id, branch, amount) => {
  const offer = offers.find((entry) => entry.venueId === id);
  expect(offer).toMatchObject({
    source: `https://www.belhaven.co.uk/pubs/${branch}/burns-night`,
    title: `Burns Night main and drink for £${amount}`,
  });
});
