import { expect, it, vi } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { offerPackOf } from "@/lib/offerPackAddress";
import { publishedOffers } from "@/lib/publishedOffers";
import { mapDrinkPubs, offerPacks, offerVenueIds } from "@/lib/publishedOfferPacks";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";

it("publishes each listed pub's own record, unchanged, in the pack the map sheet asks for", () => {
  const packs = offerPacks();
  expect(packs.flatMap((pack) => Object.keys(pack)).sort()).toEqual([...offerVenueIds].sort());
  for (const [index, pack] of packs.entries()) {
    // A value JSON drops or rewrites would reach the sheet changed.
    expect(JSON.parse(JSON.stringify(pack))).toStrictEqual(pack);
    for (const [venueId, deals] of Object.entries(pack)) {
      expect(offerPackOf(venueId)).toBe(index);
      expect(deals).toEqual({
        pub: publishedOffers.find((offer) => offer.venueId === venueId),
        branch: untimedBranchOffers(venueId),
      });
    }
  }
});

it("builds the packs in a production build that has no deploy revision yet", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "");
  vi.resetModules();
  try {
    const built = await import("@/lib/publishedOfferPacks");
    expect(built.offerPacks()).toStrictEqual(offerPacks());
  } finally {
    vi.unstubAllEnvs();
  }
});

it("only marks timed drink offers live, including overnight, until expiry or an excluded day", async () => {
  const { mapDrinkDeals } = await import("@/lib/mapDrinkDeals");
  const pub = {
    ...publishedOffers[0]!, title: "Two cocktails for £12", checkedAt: "2026-12-12", endDate: undefined,
    windows: [{ days: [2], start: "21:00", end: "01:00" }],
    exceptions: {}, dayDeals: [{ days: [2], title: "£3 pints" }],
  };
  const at = (when: string, overrides = {}) => mapDrinkDeals([{ ...pub, ...overrides }], Date.parse(when + "Z"));
  expect(at("2026-12-29T20:59").live).toHaveLength(0);
  expect(at("2026-12-29T20:59").upcoming[0]?.title).toBe(pub.title);
  expect(at("2026-12-29T21:00").live).toHaveLength(1);
  expect(at("2026-12-30T00:59").live).toHaveLength(1);
  expect(at("2026-12-30T01:00").live).toHaveLength(0);
  expect(at("2026-12-30T00:01", { exceptions: { "2026-12-30": [] } }).live).toHaveLength(0);
  expect(at("2026-12-29T21:30", { checkedAt: "2026-09-15" }).live).toHaveLength(0);
  expect(at("2026-12-29T21:30", { title: "Two pizzas for £10" }).live).toHaveLength(0);
});

it("shows Trent House's £2 drinks for one hour without advertising a £2 pint", async () => {
  const { mapDrinkDeals } = await import("@/lib/mapDrinkDeals");
  const trent = mapDrinkPubs().filter((pub) => pub.venueId === "venue-uk-w455526332");
  expect(trent).toHaveLength(1);
  const live = (time: string) => mapDrinkDeals(trent, Date.parse("2027-01-03T" + time + ":00Z")).live;
  expect(live("19:30")).toEqual([]);
  const [slot] = live("20:00");
  expect(slot?.title).toContain("draughts, house spirits and bottles for £2");
  expect(slot?.pintDeal).toBeUndefined();
  expect(live("20:59")).toEqual([slot]);
  expect(live("21:00")).toEqual([]);
});

it("keeps Swansea's pint and mixer prices with the correct venue and weekdays", () => {
  const pubs = mapDrinkPubs();
  const sessions = pubs.find((pub) => pub.venueId === "venue-uk-n11728027373")!;
  const coach = pubs.find((pub) => pub.venueId === "venue-uk-w835448802")!;
  expect(sessions).toMatchObject({ name: "Sessions by Mumbles Brewery", town: "Swansea" });
  expect(coach).toMatchObject({ name: "The Coach House", town: "Swansea" });
  const now = Date.parse("2027-01-02T10:00:00Z");
  const [slot] = offerSlots(sessions, "2027-01-02", now);
  expect(slot).toMatchObject({ pintDeal: true, start: "12:00", end: "19:00" });
  expect(slot?.title).toContain("£3 pints");
  expect(slot?.terms).toContain("£3 for a single or £4 for a double");
  expect(offerSlots(coach, "2027-01-02", now)).toEqual([]);
  expect(offerSlots(coach, "2027-01-03", now)).toMatchObject([{ title: "Amstel for £5 a pint" }]);
});

it("keeps the Wednesday WKD price separate from the other Reflex specials", () => {
  const id = "venue-bhm-1xraqg2";
  const pub = offerPacks()[offerPackOf(id)]![id]?.pub;
  expect(pub).toMatchObject({ name: "Reflex 80s Bar", town: "Birmingham", windows: [] });
  const now = Date.parse("2027-01-04T12:00:00Z");
  const titles = (date: string) => dayDealsForVisit(pub!, date, now).map((deal) => deal.title);
  const usual = "Sourz shots for £1.50 and Woo Woo cocktails for £1.99";
  expect(titles("2027-01-05")).toEqual([usual]);
  expect(titles("2027-01-06")).toEqual([usual, "Wednesday WKD for £1.50"]);
  expect(titles("2027-01-08")).toEqual([usual]);
  expect(titles("2027-01-09")).toEqual([]);
  expect(mapDrinkPubs().some((row) => row.venueId === id)).toBe(false);
});

it("does not turn a missing start or finish into a live pint offer", () => {
  const packs = offerPacks();
  const now = Date.parse("2027-01-05T18:30:00Z");
  for (const [id, title] of [
    ["venue-uk-w299340340", "John Smiths or Fosters for £2 a pint"],
    ["venue-uk-w176136344", "Tuesday real ales for £2.80 from 6pm"],
  ] as const) {
    const pub = packs[offerPackOf(id)]![id]?.pub;
    expect(pub).toBeDefined();
    expect(dayDealsForVisit(pub!, "2027-01-05", now)).toMatchObject([{ title }]);
    expect(offerSlots(pub!, "2027-01-05", now)).toEqual([]);
    expect(dayDealsForVisit(pub!, "2027-01-06", now)).toEqual([]);
  }
});
