import { expect, it } from "vitest";

import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { parseUkPriceBundleRows } from "@/lib/ukPriceBundle";

const bromley = "venue-uk-n11068119080";
const glasgow = "venue-uk-n5318342497";
const aberdeen = "venue-uk-n9209792498";
const reviewed = Date.parse("2027-01-04T14:00:00Z");

function offer(id: string) {
  const matches = publishedOffers.filter((o) => o.venueId === id);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("shows the Bromley two-for-one only on opening nights from 6pm to 9pm", () => {
  const club = offer(bromley);
  expect(club.source).toBe("https://www.cocktailakademia.com/menu");
  expect(club.terms).toContain("same cocktail");
  expect(slotsForVisit(club, "2027-01-07", "17:59", reviewed)).toEqual([]);
  for (const day of ["07", "08", "09", "10"]) {
    expect(slotsForVisit(club, "2027-01-" + day, "18:00", reviewed)).toMatchObject([{ start: "18:00", end: "21:00" }]);
  }
  expect(slotsForVisit(club, "2027-01-10", "21:00", reviewed)).toEqual([]);
  for (const day of ["04", "05", "06"]) expect(offerSlots(club, "2027-01-" + day, reviewed)).toEqual([]);
  expect(offerSlots(club, "2027-01-28", Date.parse("2027-01-28T16:00:00Z"))).toEqual([]);
});

it("keeps the AXM Thursday prices out of ordinary drink and calendar results", async () => {
  const club = offer(glasgow);
  const special = dayDealsForVisit(club, "2027-01-07", reviewed);
  expect(special.map((entry) => entry.title)).toEqual(["Vodka mixers for £2.50", "Shots for £2", "Classic Venom for £7"]);
  expect(dayDealsForVisit(club, "2027-01-08", reviewed)).toEqual([]);
  expect(offerSlots(club, "2027-01-07", reviewed)).toEqual([]);
  expect(publishedOffers.some((o) => o.venueId === "venue-uk-n721574247" && o.source === club.source)).toBe(false);
  expect((await readHarvestOverlayPrices(glasgow, [])).drinkMenu).toBeUndefined();
});

it("stops the Aberdeen birthday entry offer at 11.30pm without timing the drinks themselves", () => {
  const club = offer(aberdeen);
  expect(club.source).toBe("https://tropicanaaberdeen.co.uk/birthdays");
  const before = Date.parse("2027-01-08T23:29:59Z");
  expect(dayDealsForVisit(club, "2027-01-08", before)).toHaveLength(1);
  expect(dayDealsForVisit(club, "2027-01-08", before + 1000)).toEqual([]);
  expect(dayDealsForVisit(club, "2027-01-09", before)).toHaveLength(1);
  expect(dayDealsForVisit(club, "2027-01-10", before)).toEqual([]);
  expect(offerSlots(club, "2027-01-08", before)).toEqual([]);
  for (const term of ["book", "wristband", "photo ID", "7-day", "11:30pm", "capacity"]) expect(club.terms.toLowerCase()).toContain(term.toLowerCase());
  expect(publishedOffers.some((o) => o.venueId === "venue-uk-n3112300366" && o.source === club.source)).toBe(false);
});

it("accepts the exact Bromley menu identity and serving but refuses a pint or an unsupported date", () => {
  const club = reviewedBaseClub(bromley);
  expect(club?.name).toBe("Cocktail Akademia");
  if (!club || !("menu" in club)) throw Error("missing menu");
  const item = {
    name: club.name, venueId: club.id, lane: "site-harvest", standing: "listed", publisher: club.publisher,
    sourceUrl: club.menu, observedAt: "2025-08-18", menuOnly: true,
    drinkLabel: "Prosecco", category: "wine", priceGbp: 39, servingSize: "Bottle",
  };
  expect(parseUkPriceBundleRows([item])).toHaveLength(1);
  for (const change of [
    { venueId: glasgow }, { observedAt: "2026-12-27" }, { publisher: "other" },
    { sourceUrl: club.website }, { servingSize: "Glass" }, { menuOnly: false },
    { category: "beer", servingSize: "Pint" }, { drinkLabel: "Silver package" },
  ]) expect(parseUkPriceBundleRows([{ ...item, ...change }])).toEqual([]);
});

it("keeps Bromley packages and mixers as dated menu totals", async () => {
  const { drinkMenu, listedPrice } = await readHarvestOverlayPrices(bromley, []);
  expect(listedPrice).toBeUndefined();
  expect(drinkMenu).toHaveLength(16);
  expect(drinkMenu?.every((v) => v.provenance.menuOnly && v.provenance.observedAt === "2025-08-18")).toBe(true);
  expect(drinkMenu?.filter((v) => v.servingSize === "Bottle")).toHaveLength(6);
  expect(drinkMenu?.filter((v) => v.servingSize === "Bottle with 6 Red Bulls")).toHaveLength(5);
  expect(drinkMenu?.filter((v) => v.servingSize === "Package total")).toHaveLength(3);
});

const newport = "venue-uk-n6871293504";
const plymouth = "venue-uk-w1206221413";

it("separates the Legacy celebration packages from ordinary VIP booth totals", async () => {
  const club = offer(newport);
  for (const date of ["2027-01-08", "2027-01-09"]) {
    const birthday = dayDealsForVisit(club, date, reviewed);
    expect(birthday.map((deal) => deal.title)).toEqual([
      "Birthday Show with AU for £80", "Birthday Show with Cîroc for £100", "Birthday Show with a bottle choice for £120",
    ]);
    for (const deal of birthday) {
      expect(deal.terms).toContain("8 to 12");
      expect(deal.terms).toContain("mixers");
      expect(deal.terms).toContain("tickets");
    }
    expect(offerSlots(club, date, reviewed)).toEqual([]);
  }
  expect(dayDealsForVisit(club, "2027-01-07", reviewed)).toEqual([]);
  expect(dayDealsForVisit(club, "2027-01-10", reviewed)).toEqual([]);
  expect(dayDealsForVisit(club, "2027-01-29", Date.parse("2027-01-29T12:00:00Z"))).toEqual([]);
  const booth = untimedBranchOffers(newport);
  expect(booth?.source).toBe("https://legacynewport.co.uk/");
  expect(booth?.deals.map((deal) => deal.title)).toEqual([
    "VIP booth with one 70cl bottle for £100", "VIP booth with two bottles for £180",
  ]);
  expect(untimedDealVenueIds.filter((id) => id === newport)).toEqual([newport]);
  expect(untimedBranchOffers("venue-uk-n12707309097")).toBeUndefined();
  expect((await readHarvestOverlayPrices(newport, [])).drinkMenu).toBeUndefined();
});

it("keeps the two Plymouth Thursday prices on the club, without inferring DJ or pint hours", async () => {
  const club = offer(plymouth);
  expect(club.source).toBe("https://outoutibiza.com/");
  expect(club.address).toContain("11 The Parade");
  const thursday = dayDealsForVisit(club, "2027-01-07", reviewed);
  expect(thursday.map((deal) => deal.title)).toEqual(["Pints for £3.50", "Mainline spirits for £3.50"]);
  expect(dayDealsForVisit(club, "2027-01-08", reviewed)).toEqual([]);
  expect(dayDealsForVisit(club, "2026-12-31", Date.parse("2026-12-29T12:00:00Z"))).toEqual([]);
  expect(offerSlots(club, "2027-01-07", reviewed)).toEqual([]);
  expect(untimedBranchOffers(plymouth)).toBeUndefined();
  for (const id of ["venue-uk-w1206221415", "venue-uk-n12370702181"]) {
    expect(publishedOffers.some((item) => item.venueId === id && item.source === club.source)).toBe(false);
  }
  expect((await readHarvestOverlayPrices(plymouth, [])).drinkMenu).toBeUndefined();
});
