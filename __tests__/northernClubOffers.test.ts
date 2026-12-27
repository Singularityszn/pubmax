import { expect, it } from "vitest";

import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { parseUkPriceBundleRows } from "@/lib/ukPriceBundle";

const halifax = "venue-uk-w566220179";
const manchester = "venue-uk-n5832926287";
const now = Date.parse("2027-01-03T16:00:00Z");

function deals(id: string) {
  const entries = publishedOffers.filter((entry) => entry.venueId === id);
  expect(entries).toHaveLength(1);
  return entries[0]!;
}

it("shows the Halifax offer only on a confirmed Friday or Saturday night before 11pm", () => {
  const offer = deals(halifax);
  expect(offer.source).toBe("https://acapulcohalifax.com/");
  expect(slotsForVisit(offer, "2027-01-08", "21:29", now)).toEqual([]);
  expect(slotsForVisit(offer, "2027-01-08", "21:30", now)).toMatchObject([
    { title: "75p drinks before 11pm", start: "21:30", end: "23:00" },
  ]);
  expect(slotsForVisit(offer, "2027-01-09", "22:59", now)).toHaveLength(1);
  expect(slotsForVisit(offer, "2027-01-09", "23:00", now)).toEqual([]);
  expect(slotsForVisit(offer, "2027-01-09", "15:30", now)).toEqual([]);
  expect(offerSlots(offer, "2027-01-10", now)).toEqual([]);
  expect(offerSlots(offer, "2027-01-01", Date.parse("2026-12-29T18:00:00Z"))).toEqual([]);
  expect(offerSlots(offer, "2027-01-29", Date.parse("2027-01-29T12:00:00Z"))).toEqual([]);
});

it("keeps the Cruz app prices conditional and never subtracts the discount twice", () => {
  const club = deals(manchester);
  expect(untimedDealVenueIds).toContain(manchester);
  const untimed = untimedBranchOffers(manchester)!;
  expect(untimed.source).toBe(club.source);
  expect(untimed.venueName).toBe("Cruz 101");
  expect(untimed.notice).toContain("already include");
  expect(untimed.notice).toContain("from £3.20");
  expect(untimed.deals.map((item) => item.title)).toEqual([
    "Shots for £1.50", "Single house vodka and mixer for £5.20", "Double house vodka and mixer for £7",
    "Double house vodka and Red Bull for £7", "Four premium shots for £12", "Four Jägerbombs for £10",
  ]);
  expect(untimed.deals.every((d) => d.terms.includes("Cruz app"))).toBe(true);
  const tuesday = dayDealsForVisit(club, "2027-01-05", now);
  expect(tuesday).toHaveLength(2);
  expect(tuesday[0]?.terms).toContain("before 3am");
  expect(tuesday[1]?.terms).toContain("each drink");
  expect(dayDealsForVisit(club, "2027-01-06", now)).toEqual([]);
  expect(dayDealsForVisit(club, "2027-01-07", now)).toHaveLength(1);
  expect(dayDealsForVisit(club, "2027-01-10", now)).toHaveLength(1);
  expect(offerSlots(club, "2027-01-05", now)).toEqual([]);
});

it("does not use a 75p promotion or a member price to populate a menu or pint comparison", async () => {
  for (const id of [halifax, manchester]) {
    const club = reviewedBaseClub(id);
    expect(club).toBeDefined();
    expect(club).not.toHaveProperty("menu");
    const overlay = await readHarvestOverlayPrices(id, []);
    expect(overlay.listedPrice).toBeUndefined();
    expect(overlay.drinkMenu).toBeUndefined();
    expect(parseUkPriceBundleRows([{
      venueId: id, category: "beer", drinkLabel: "Lager", servingSize: "Pint", priceGbp: 0.75,
      standing: "listed", lane: "site-harvest", observedAt: "2026-12-27", menuOnly: true,
      publisher: "acapulcohalifax.com", sourceUrl: club?.website, name: club?.name,
    }])).toEqual([]);
  }
});
