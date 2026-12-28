import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { CITY_VENUE_ID_PREFIX } from "@/lib/cityVenueIds";
import type { CityId } from "@/lib/cities";
import { calculateCrawlCost, CRAWL_LIMITS, parsePriceToPence, parseWholeNumber } from "@/lib/crawlCostCalculator";
import { seedCrawlState } from "@/lib/crawlSeed";
import { buildCrawlMapHref, encodeCrawl } from "@/lib/crawlUrl";
import { addMorePubsList } from "@/lib/planAddMorePubs";
import { routePriceTotals } from "@/lib/planRouteView";
import { byPriceThen } from "@/lib/planStopSwap";
import { roundTransfers } from "@/lib/roundSettlement";
import { equalSharePence, splitRoundTab } from "@/lib/splitRoundTab";
import { initialFilters } from "@/lib/venues";

import { check, hostileText } from "./invariantRun";

const suffix = fc.stringMatching(/^[a-z0-9]{4,12}$/);
/** Ids no real pub holds, so no generated stop is a pub the closed list names. */
const londonId = suffix.map((tail) => `venue-zz9${tail}`);
const CITY_IDS = Object.keys(CITY_VENUE_ID_PREFIX) as CityId[];

describe("the crawl cost", () => {
  const whole = (field: keyof typeof CRAWL_LIMITS) => fc.integer(CRAWL_LIMITS[field]);
  const valid = fc.record({ people: whole("people"), stops: whole("stops"), drinksPerStop: whole("drinksPerStop"), pricePence: whole("pricePence") });

  it("adds up four ways: by person, by stop, by round and by drink", async () => {
    await check(fc.property(valid, (input) => {
      const cost = calculateCrawlCost(input);
      if (!cost.ok) throw new Error(cost.message);
      expect(cost.totalPence).toBe(cost.perPersonPence * input.people);
      expect(cost.totalPence).toBe(cost.perStopPence * input.stops);
      expect(cost.totalPence).toBe(cost.roundPence * cost.roundsTotal);
      expect(cost.totalPence).toBe(cost.drinksTotal * input.pricePence);
      expect(cost.drinksTotal).toBe(cost.drinksEach * input.people);
      expect(cost.rounds.fewest * input.people + cost.rounds.buyingOneMore).toBe(cost.roundsTotal);
      expect(cost.rounds.buyingOneMore).toBeLessThan(input.people);
      expect(cost.rounds.gapPence).toBe(cost.rounds.buyingOneMore === 0 ? 0 : cost.roundPence);
      expect(Number.isSafeInteger(cost.totalPence) && cost.totalPence > 0).toBe(true);
    }));
  });

  it("names the field for any number outside its range, and never returns a total made from one", async () => {
    const odd = fc.oneof(fc.integer({ min: -50, max: 6000 }), fc.double(), fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, -0, 0.5, 1e21));
    await check(fc.property(fc.record({ people: odd, stops: odd, drinksPerStop: odd, pricePence: odd }), (input) => {
      const inRange = (["people", "stops", "drinksPerStop", "pricePence"] as const)
        .find((field) => !(Number.isInteger(input[field]) && input[field] >= CRAWL_LIMITS[field].min && input[field] <= CRAWL_LIMITS[field].max));
      const cost = calculateCrawlCost(input);
      expect(cost.ok).toBe(inRange === undefined);
      if (!cost.ok) expect(cost.field).toBe(inRange);
    }));
  });

  it("reads a typed price to the penny and anything else as no price", async () => {
    for (let pence = 0; pence <= 99_999; pence += 1) {
      const pounds = Math.floor(pence / 100);
      const typed = `${pounds}.${String(pence % 100).padStart(2, "0")}`;
      if (parsePriceToPence(typed) !== pence || parsePriceToPence(`£${typed}`) !== pence) throw new Error(`${typed} read as ${parsePriceToPence(typed)}`);
    }
    await check(fc.property(hostileText, (typed) => {
      for (const read of [parsePriceToPence(typed), parseWholeNumber(typed)]) {
        expect(Number.isNaN(read) || (Number.isInteger(read) && read >= 0 && read <= 99_999)).toBe(true);
      }
    }));
    for (const typed of ["", "5.855", "-5", "1e3", "5,85", "0x10", "Infinity", " 6 . 2 ", "１２"]) expect(parsePriceToPence(typed)).toBeNaN();
  });
});

describe("a split tab", () => {
  it("shares a total to the penny, and no two shares are more than a penny apart", async () => {
    await check(fc.property(fc.integer({ min: 0, max: 5_000_000 }), fc.integer({ min: 1, max: 40 }), (total, people) => {
      const shares = Array.from({ length: people }, (_, position) => equalSharePence(total, people, position));
      expect(shares.reduce((sum, share) => sum + share, 0)).toBe(total);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }));
  });

  const T0 = Date.UTC(2027, 2, 27, 19);
  const night = fc.tuple(
    fc.uniqueArray(fc.stringMatching(/^[a-z]{3,8}$/), { minLength: 1, maxLength: 8 }),
    fc.array(fc.record({ payer: fc.nat(7), afterMinutes: fc.integer({ min: 0, max: 600 }), totalPence: fc.integer({ min: 1, max: 100_000 }) }), { maxLength: 12 }),
    fc.option(fc.integer({ min: 1, max: 600 }), { nil: null }),
  ).map(([handles, rounds, lastLeavesAfter]) => ({
    members: handles.map((handle, index) => ({
      handle, joinedAt: new Date(T0).toISOString(),
      departedAt: index === handles.length - 1 && handles.length > 1 && lastLeavesAfter !== null ? new Date(T0 + lastLeavesAfter * 60_000).toISOString() : null,
    })),
    spends: rounds.map((round, index) => ({
      id: `spend-${String(index).padStart(2, "0")}`, payerHandle: handles[round.payer % Math.max(1, handles.length - 1)]!,
      recordedAt: new Date(T0 + round.afterMinutes * 60_000).toISOString(), totalPence: round.totalPence,
    })),
  }));

  it("splits every round so that what was paid, what is owed and the total are one figure, in any order of rows", async () => {
    await check(fc.property(night, ({ members, spends }) => {
      const tab = splitRoundTab(members, spends);
      expect(tab).not.toBeNull();
      const spent = spends.reduce((sum, spend) => sum + spend.totalPence, 0);
      expect(tab!.totalPence).toBe(spent);
      expect(tab!.people.reduce((sum, person) => sum + person.paidPence, 0)).toBe(spent);
      expect(tab!.people.reduce((sum, person) => sum + person.sharePence, 0)).toBe(spent);
      expect(tab!.people.reduce((sum, person) => sum + person.roundsBought, 0)).toBe(spends.length);
      expect(tab!.people.every((person) => Number.isSafeInteger(person.sharePence) && person.sharePence >= 0)).toBe(true);
      expect(splitRoundTab(members.toReversed(), spends.toReversed())).toEqual(tab);

      const { transfers, leftOut } = roundTransfers(tab!.people);
      expect(leftOut).toBe(false);
      const net = new Map(tab!.people.map((person) => [person.handle, person.paidPence - person.sharePence]));
      for (const transfer of transfers) {
        expect(transfer.amountPence).toBeGreaterThan(0);
        expect(transfer.from).not.toBe(transfer.to);
        net.set(transfer.from, net.get(transfer.from)! + transfer.amountPence);
        net.set(transfer.to, net.get(transfer.to)! - transfer.amountPence);
      }
      expect([...net.values()].every((left) => left === 0)).toBe(true);
      expect(transfers.length).toBeLessThan(Math.max(1, tab!.people.length));
    }));
  });

  it("refuses a round with a time or a figure that is not one, whatever the row order", async () => {
    const bad = fc.constantFrom(
      { recordedAt: "not a time", totalPence: 500 }, { recordedAt: new Date(T0).toISOString(), totalPence: 0 },
      { recordedAt: new Date(T0).toISOString(), totalPence: 1.5 }, { recordedAt: new Date(T0 - 1).toISOString(), totalPence: 500 },
      { recordedAt: new Date(T0).toISOString(), totalPence: Number.NaN },
    );
    await check(fc.property(night, bad, fc.nat(12), ({ members, spends }, wrong, at) => {
      const rows = [...spends];
      rows.splice(at % (rows.length + 1), 0, { id: "spend-bad", payerHandle: members[0]!.handle, ...wrong });
      expect(splitRoundTab(members, rows)).toBeNull();
      expect(splitRoundTab(members.toReversed(), rows.toReversed())).toBeNull();
    }), 500);
  });
});

describe("the route total", () => {
  const amount = fc.oneof(
    fc.integer({ min: 1, max: 2000 }),
    fc.constantFrom<number | null | undefined>(null, undefined, 0, -450, 4.5, Number.NaN, Number.POSITIVE_INFINITY, 1e20),
  );

  it("is the sum of its priced stops, a full total only when every stop is priced, and never a sum across two currencies", async () => {
    await check(fc.property(fc.array(amount, { maxLength: 12 }), fc.boolean(), (amounts, abroad) => {
      const stops = amounts.map((_, index) => ({ venueId: abroad && index === 0 ? "venue-ie-n1" : `venue-zz9${index}` }));
      const priced = amounts.filter((pence): pence is number => typeof pence === "number" && Number.isSafeInteger(pence) && pence > 0);
      const totals = routePriceTotals(amounts, stops);
      expect(totals.pricedStops).toBe(priced.length);
      const mixed = abroad && amounts.length > 1;
      if (mixed) {
        expect(totals).toMatchObject({ currency: null, pricePence: null, subtotalPence: null });
        return;
      }
      const sum = priced.reduce((total, pence) => total + pence, 0);
      expect(totals.subtotalPence).toBe(priced.length > 0 ? sum : null);
      expect(totals.pricePence).toBe(priced.length === amounts.length && priced.length > 0 ? sum : null);
    }));
  });
});

describe("a crawl link", () => {
  const state = fc.record({
    mode: fc.constantFrom<"suggest" | "build">("suggest", "build"),
    stopCount: fc.integer({ min: 4, max: 7 }),
    routeWindow: fc.constantFrom(15, 20, 25, 30),
    query: fc.string({ maxLength: 80 }).map((text) => text.trim()),
    builtIds: fc.array(londonId, { maxLength: 12 }),
    selectedVenueId: fc.oneof(londonId, fc.constant("")),
    bandId: fc.constantFrom("", "river-history"),
    landmarkId: fc.constantFrom("", "big-ben"),
    garden: fc.boolean(),
  });

  it("comes back as it was written: mode, stops in order, selection and filters", async () => {
    await check(fc.property(state, ({ stopCount, routeWindow, query, garden, ...rest }) => {
      const filters = { ...initialFilters, stopCount, routeWindow, query, requireBeerGarden: garden };
      const link = encodeCrawl({ ...rest, filters });
      const read = seedCrawlState(link);
      expect(read.builtIds).toEqual(rest.builtIds);
      expect(read).toMatchObject({ mode: rest.mode, selectedVenueId: rest.selectedVenueId, bandId: rest.bandId, landmarkId: rest.landmarkId });
      expect(read.filters).toEqual(filters);
      expect(seedCrawlState(`?${link}`)).toEqual(read);
      expect(encodeCrawl({ ...read, filters: read.filters })).toBe(link);
    }));
  });

  it("is read from any text without a throw, into a whole state with a stop count from 4 to 7", async () => {
    const piece = fc.constantFrom("mode=build", "mode=", "pubs=", "pubs=,,", "pubs=a,a", "stops=11", "stops=NaN", "stops=-1", "stops=", "win=1e9", "max=abc",
      "max=-0", "sel=", "zone=7", "drink=other", "routeDrink=other", "routeServing=x", "crawl=%00", "alt=pint", "%", "&&", "=", "pubs=%E0%A4%A");
    const search = fc.oneof(hostileText, fc.array(piece, { maxLength: 6 }).map((parts) => parts.join("&")));
    await check(fc.property(search, (text) => {
      const read = seedCrawlState(text);
      expect(read.mode === "suggest" || read.mode === "build").toBe(true);
      expect(Number.isInteger(read.filters.stopCount) && read.filters.stopCount >= 4 && read.filters.stopCount <= 7).toBe(true);
      expect(read.filters.routeWindow >= 15 && read.filters.routeWindow <= 30).toBe(true);
      expect(read.builtIds.every((id) => id.length > 0 && id === id.trim())).toBe(true);
      expect(read.filters.query.length).toBeLessThanOrEqual(80);
    }), 5000);
  });

  it("opens a plan's stops on one map in their order, and gives no link for one stop or two cities", async () => {
    const cityIds = fc.tuple(fc.constantFrom(...CITY_IDS), fc.uniqueArray(suffix, { minLength: 2, maxLength: 10 }))
      .map(([cityId, tails]) => ({ cityId, ids: tails.map((tail) => `venue-${CITY_VENUE_ID_PREFIX[cityId]}-${tail}`) }));
    await check(fc.property(fc.uniqueArray(londonId, { minLength: 2, maxLength: 10 }), cityIds, (london, city) => {
      for (const ids of [london, city.ids]) {
        const href = buildCrawlMapHref(ids);
        expect(href).not.toBeNull();
        const read = seedCrawlState(String(href).split("?")[1] ?? "");
        expect(read.mode).toBe("build");
        expect(read.builtIds).toEqual(ids);
      }
      expect(buildCrawlMapHref([london[0]!, city.ids[0]!])).toBeNull();
      expect(buildCrawlMapHref([city.ids[0]!, london[0]!])).toBeNull();
      expect(buildCrawlMapHref([london[0]!])).toBeNull();
      expect(buildCrawlMapHref([])).toBeNull();
    }), 500);
  });
});

describe("sort orders", () => {
  const row = fc.record({
    venueId: londonId,
    estimatedPintPricePence: fc.option(fc.integer({ min: 300, max: 320 }), { nil: null }),
  });

  it("puts priced pubs first and cheapest first, keeps ties and unpriced pubs in their own order, and loses none", async () => {
    await check(fc.property(fc.array(row, { maxLength: 12 }), (rows) => {
      const tagged = rows.map((entry, index) => ({ ...entry, index }));
      const sorted = byPriceThen(tagged);
      expect(sorted.map((entry) => entry.index).sort((a, b) => a - b)).toEqual(tagged.map((entry) => entry.index));
      for (let at = 1; at < sorted.length; at += 1) {
        const before = sorted[at - 1]!;
        const after = sorted[at]!;
        const cheaper = (before.estimatedPintPricePence ?? Infinity) <= (after.estimatedPintPricePence ?? Infinity);
        expect(cheaper).toBe(true);
        if (before.estimatedPintPricePence === after.estimatedPintPricePence) expect(before.index).toBeLessThan(after.index);
      }
    }));
  });

  it("lists pubs to add nearest first, with no chosen pub, no pub twice, and the 30 minute split complete", async () => {
    const pub = fc.record({
      id: londonId, name: fc.constantFrom("The Crown", "The Anchor", "Red Lion", "The Crown"),
      lat: fc.double({ min: 51.4, max: 51.6, noNaN: true }), lng: fc.double({ min: -0.3, max: 0.1, noNaN: true }),
    });
    await check(fc.property(fc.uniqueArray(pub, { maxLength: 60, selector: (entry) => entry.id }), fc.nat(5), (pubs, chosenCount) => {
      const chosen = new Set(pubs.slice(0, chosenCount).map((entry) => entry.id));
      const last = { lat: 51.5, lng: -0.1 };
      const lists = [addMorePubsList(pubs, last, chosen, ""), addMorePubsList(pubs.toReversed(), last, chosen, "")];
      const [list] = lists;
      const rows = [...list!.near, ...list!.far];
      expect(rows.length).toBe(Math.min(40, pubs.length - chosen.size));
      expect(rows.some((entry) => chosen.has(entry.pub.id))).toBe(false);
      expect(new Set(rows.map((entry) => entry.pub.id)).size).toBe(rows.length);
      expect(list!.near.every((entry) => entry.walkMinutes! <= 30) && list!.far.every((entry) => entry.walkMinutes! > 30)).toBe(true);
      for (let at = 1; at < rows.length; at += 1) expect(rows[at - 1]!.walkMinutes!).toBeLessThanOrEqual(rows[at]!.walkMinutes!);
      const key = (entry: (typeof rows)[number]) => `${entry.walkMinutes}:${entry.pub.name}`;
      expect([...lists[1]!.near, ...lists[1]!.far].map(key)).toEqual(rows.map(key));
    }), 1000);
  });
});
