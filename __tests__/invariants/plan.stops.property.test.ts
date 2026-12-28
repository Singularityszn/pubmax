// @vitest-environment jsdom

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { CITIES, type CityId } from "@/lib/cities";
import { CITY_VENUE_ID_PREFIX, cityIdFromVenueId } from "@/lib/cityVenueIds";
import { cleanCreatePlan } from "@/lib/plan";
import {
  appendMapPubToManualDraft, canonicalPlanDraftForWrite, parsePlanDraftEnvelope, PLAN_DRAFT_KEY,
  planDraftCityId, readPlanDraftEnvelope, writePlanDraftEnvelope, type StoredPlanDraft,
} from "@/lib/planDraft";
import {
  createPlanIntakeDraft, PLAN_INTAKE_DRAFT_TTL_MS, readPlanIntakeDraft, writePlanIntakeDraft,
} from "@/lib/planIntake";
import {
  orderedRouteStops, routeHasChanged, seedRouteDraft, stopWithNextAlternative, validRouteDraft, type EditableStop,
} from "@/lib/planRouteEditor";
import {
  isPlanStopCount, matchPlanStopCount, MAX_PLAN_STOP_COUNT, normalizePlanStopCount, PLAN_STOP_COUNTS,
} from "@/lib/planStopCount";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { dropIndex, moveItem, reorderShifts, type StopSlot } from "@/lib/planStopReorder";
import { swapDraftStop, type SwappableStop } from "@/lib/planStopSwap";
import { carryMapPlan, startPlanDraft } from "@/lib/startPlanDraft";

import { check, hostileText } from "./invariantRun";

const DAY_MS = 24 * 60 * 60 * 1000;
const bag = (values: readonly string[]) => [...values].sort();

const suffix = fc.stringMatching(/^[a-z0-9]{1,12}$/);
const londonId = suffix.map((tail) => `venue-${tail}`);
const CITY_IDS = Object.keys(CITY_VENUE_ID_PREFIX) as CityId[];
const cityVenue = fc.tuple(fc.constantFrom(...CITY_IDS), suffix)
  .map(([cityId, tail]) => ({ cityId, venueId: `venue-${CITY_VENUE_ID_PREFIX[cityId]}-${tail}` }));
const nationalId = fc.integer({ min: 1, max: 999_999_999 }).map((ref) => `venue-uk-n${ref}`);
const name = fc.string({ minLength: 1, maxLength: 30 }).filter((text) => text.trim().length > 0);

/** Stops with the keys a draft stores: 1, 2, 3 in order. */
function draftOf(venueIds: readonly string[], extra: Partial<StoredPlanDraft> = {}): StoredPlanDraft {
  return {
    title: "", creatorName: "", startTime: "", conciergeQuery: "",
    stops: venueIds.map((venueId, index) => ({ key: index + 1, venueId, venueName: `Pub ${index + 1}` })),
    ...extra,
  };
}

function memoryStorage() {
  const held = new Map<string, string>();
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
}

describe("the stop count", () => {
  it("is the whole numbers 1 to 10 and nothing else", async () => {
    expect([...PLAN_STOP_COUNTS]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(MAX_PLAN_STOP_COUNT).toBe(10);
    for (let count = -2; count <= 13; count += 1) expect(isPlanStopCount(count)).toBe(count >= 1 && count <= 10);
    await check(fc.property(fc.anything(), (value) => {
      const counted = isPlanStopCount(value);
      expect(counted).toBe(typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10);
      expect(isPlanStopCount(normalizePlanStopCount(value))).toBe(true);
    }));
    await check(fc.property(fc.oneof(hostileText, fc.integer({ min: -5, max: 500 }).map((count) => `${count} pubs`)), (text) => {
      const matched = matchPlanStopCount(text);
      expect(matched === undefined || isPlanStopCount(matched)).toBe(true);
    }));
  });
});

describe("reorder", () => {
  const items = fc.array(fc.oneof(londonId, fc.constantFrom("venue-a", "venue-a", "venue-b")), { maxLength: 12 });
  const anyIndex = fc.oneof(fc.integer({ min: -3, max: 14 }), fc.constantFrom(0.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY));

  it("moves one stop and loses or repeats none, for any pair of indexes", async () => {
    await check(fc.property(items, anyIndex, anyIndex, (list, from, to) => {
      const before = [...list];
      const moved = moveItem(list, from, to);
      expect(list).toEqual(before);
      expect(moved).not.toBe(list);
      expect(moved).toHaveLength(list.length);
      expect(bag(moved)).toEqual(bag(list));
      const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= 0 && from < list.length && to < list.length;
      if (!valid) return;
      expect(moved[to]).toBe(list[from]);
      expect(moved.filter((_, index) => index !== to)).toEqual(list.filter((_, index) => index !== from));
      expect(moveItem(moved, to, from)).toEqual(list);
    }));
  });

  const stack = fc.tuple(
    fc.array(fc.integer({ min: 20, max: 200 }), { minLength: 1, maxLength: 12 }),
    fc.integer({ min: 0, max: 24 }),
    fc.integer({ min: -500, max: 500 }),
  ).map(([heights, gap, origin]) => {
    const slots: StopSlot[] = [];
    let top = origin;
    for (const height of heights) {
      slots.push({ top, height });
      top += height + gap;
    }
    return { slots, gap };
  });

  it("drops a dragged card in a real slot, in its own slot when it has not moved, and further down the further it is dragged", async () => {
    const drag = fc.oneof(fc.double({ min: -5000, max: 5000, noNaN: true }), fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0));
    await check(fc.property(stack, fc.nat(11), drag, drag, ({ slots }, at, first, second) => {
      const from = at % slots.length;
      expect(dropIndex(slots, from, 0)).toBe(from);
      for (const dy of [first, second]) {
        const to = dropIndex(slots, from, dy);
        expect(Number.isInteger(to) && to >= 0 && to < slots.length).toBe(true);
      }
      if (first <= second) expect(dropIndex(slots, from, first)).toBeLessThanOrEqual(dropIndex(slots, from, second));
      expect(dropIndex(slots, slots.length + 3, first)).toBe(slots.length + 3);
    }));
  });

  it("lays the cards out after a move with no overlap, the same gap and the same first edge", async () => {
    await check(fc.property(stack, fc.nat(11), fc.nat(11), ({ slots, gap }, a, b) => {
      const from = a % slots.length;
      const to = b % slots.length;
      const shifts = reorderShifts(slots, from, to);
      const order = moveItem(slots.map((_, index) => index), from, to);
      let cursor = slots[0]!.top;
      for (const index of order) {
        expect(slots[index]!.top + shifts[index]!).toBe(cursor);
        cursor += slots[index]!.height + gap;
      }
    }));
  });
});

describe("stop numbers and stored order", () => {
  const position = fc.oneof(fc.integer({ min: -3, max: 14 }), fc.constantFrom(0, 1, 1, Number.NaN, Number.POSITIVE_INFINITY, -0));
  const stored = fc.array(fc.record({ venueId: londonId, position }), { maxLength: 12 });

  it("numbers the stops 1 to n and keeps every stop, whatever the stored positions are", async () => {
    await check(fc.property(stored, (stops) => {
      const numbered = numberPlanStops(stops);
      expect(numbered.map((stop) => stop.number)).toEqual(stops.map((_, index) => index + 1));
      expect(bag(numbered.map((stop) => stop.venueId))).toEqual(bag(stops.map((stop) => stop.venueId)));
      const ordered = orderedRouteStops(stops);
      expect(ordered.map((stop) => stop.position)).toEqual(stops.map((_, index) => index));
      expect(bag(ordered.map((stop) => stop.venueId))).toEqual(bag(stops.map((stop) => stop.venueId)));
    }));
  });

  it("gives one order for one set of distinct positions, however the rows arrive", async () => {
    const distinct = fc.uniqueArray(fc.integer({ min: -50, max: 50 }), { maxLength: 12 })
      .map((positions) => positions.map((value, index) => ({ venueId: `venue-${index}`, position: value })));
    await check(fc.property(distinct, (stops) => {
      const expected = [...stops].sort((a, b) => a.position - b.position).map((stop) => stop.venueId);
      for (const arrival of [stops, stops.toReversed(), [...stops.slice(3), ...stops.slice(0, 3)]]) {
        expect(numberPlanStops(arrival).map((stop) => stop.venueId)).toEqual(expected);
        expect(orderedRouteStops(arrival).map((stop) => stop.venueId)).toEqual(expected);
      }
    }));
  });
});

describe("add a pub from the map", () => {
  const held = fc.tuple(
    fc.uniqueArray(londonId, { maxLength: 12 }),
    fc.constantFrom<"manual" | "wizard" | undefined>("manual", "wizard", undefined),
  ).map(([ids, entryMode]) => draftOf(ids, { cityId: "london", ...(entryMode ? { entryMode } : {}) }));

  it("adds one stop at most, never past 10, never twice, and keeps the others in order", async () => {
    await check(fc.property(held, fc.oneof(londonId, fc.constantFrom("", "  ")), fc.boolean(), (draft, venueId, repeat) => {
      const pubId = repeat && draft.stops[0] ? draft.stops[0].venueId : venueId;
      const next = appendMapPubToManualDraft(draft, { venueId: pubId, venueName: "The Added", cityId: "london" });
      const before = draft.stops.map((stop) => stop.venueId);
      const after = next.stops.map((stop) => stop.venueId);
      const mayAdd = pubId.trim() !== "" && !before.includes(pubId) && before.length < MAX_PLAN_STOP_COUNT;
      if (!mayAdd) {
        expect(next).toBe(draft);
        return;
      }
      expect(after).toHaveLength(before.length + 1);
      expect(after.length).toBeLessThanOrEqual(MAX_PLAN_STOP_COUNT);
      expect(bag(after)).toEqual(bag([...before, pubId]));
      expect(after.filter((id) => id !== pubId)).toEqual(before);
      expect(next.stops.map((stop) => stop.key)).toEqual(after.map((_, index) => index + 1));
      expect(after.indexOf(pubId)).toBe(draft.entryMode === "manual" ? before.length : 0);
      expect(next.cityId).toBe("london");
    }));
  });

  it("never adds a pub from another city to a draft whose city is known, by its city field or by its first stop", async () => {
    await check(fc.property(cityVenue, cityVenue, fc.boolean(), fc.array(nationalId, { maxLength: 2 }), (home, away, byField, national) => {
      fc.pre(home.cityId !== away.cityId);
      const draft = draftOf([...national, home.venueId], byField ? { cityId: home.cityId } : {});
      expect(planDraftCityId(draft)).toBe(home.cityId);
      expect(appendMapPubToManualDraft(draft, { venueId: away.venueId, venueName: "Away", cityId: away.cityId })).toBe(draft);
      const london = draftOf(["venue-11iolkd"]);
      expect(planDraftCityId(london)).toBe("london");
      expect(appendMapPubToManualDraft(london, { venueId: away.venueId, venueName: "Away", cityId: away.cityId })).toBe(london);
    }));
    for (const cityId of CITY_IDS) expect(cityIdFromVenueId(`venue-${CITY_VENUE_ID_PREFIX[cityId]}-abc`)).toBe(cityId);
    expect(Object.keys(CITIES).filter((id) => id !== "london").sort()).toEqual([...CITY_IDS].sort());
  });
});

describe("swap a stop for an alternative", () => {
  const alternative = fc.record({ venueId: londonId, venueName: name, estimatedPintPricePence: fc.option(fc.integer({ min: 100, max: 1500 }), { nil: undefined }) });
  const swappable = fc.tuple(alternative, fc.uniqueArray(alternative, { maxLength: 6, selector: (row) => row.venueId }))
    .filter(([stop, alternatives]) => alternatives.every((row) => row.venueId !== stop.venueId))
    .map(([stop, alternatives]) => ({ ...stop, alternatives }) as SwappableStop);

  it("keeps every pub: the stop and its alternatives are the same set before and after, in the plan and in the saved route", async () => {
    await check(fc.property(swappable, fc.array(londonId, { maxLength: 3 }), fc.boolean(), fc.boolean(), (stop, others, excludeFirst, priceLed) => {
      const excluded = new Set([...others, ...(excludeFirst && stop.alternatives[0] ? [stop.alternatives[0].venueId] : [])]);
      const everyPub = bag([stop.venueId, ...stop.alternatives.map((row) => row.venueId)]);
      for (const swapped of [
        swapDraftStop(stop, excluded, { priceLed }),
        swapDraftStop(stop, excluded, { priceLed, confirmedVenueId: stop.alternatives.at(-1)?.venueId }),
        stopWithNextAlternative(stop as EditableStop, excluded) as SwappableStop,
      ]) {
        expect(bag([swapped.venueId, ...(swapped.alternatives ?? []).map((row) => row.venueId)])).toEqual(everyPub);
        expect(swapped.venueId === stop.venueId || !excluded.has(swapped.venueId)).toBe(true);
      }
    }));
  });

  it("seeds the route editor with the stored stops only, and offers no pub twice or one already in the route", async () => {
    const storedStop = fc.record({ venueId: londonId, venueName: name, position: fc.integer({ min: 0, max: 20 }) });
    const generatedStop = fc.record({
      venueId: fc.oneof(londonId, fc.constant("")), venueName: fc.oneof(name, fc.constant("")),
      alternatives: fc.array(fc.record({ venueId: londonId, venueName: name }), { maxLength: 4 }),
    });
    await check(fc.property(fc.array(storedStop, { maxLength: 11 }), fc.array(generatedStop, { maxLength: 11 }), (stored, generated) => {
      const seeded = seedRouteDraft(stored as EditableStop[], generated);
      expect(seeded.map((stop) => stop.venueId)).toEqual(orderedRouteStops(stored).map((stop) => stop.venueId));
      const inRoute = new Set(stored.map((stop) => canonicalBundledVenueId(stop.venueId)));
      for (const stop of seeded) {
        const offered = (stop.alternatives ?? []).map((row) => canonicalBundledVenueId(row.venueId));
        expect(new Set(offered).size).toBe(offered.length);
        expect(offered.some((id) => inRoute.has(id))).toBe(false);
      }
      if (validRouteDraft(seeded)) {
        expect(seeded.length >= 1 && seeded.length <= MAX_PLAN_STOP_COUNT).toBe(true);
        expect(new Set(seeded.map((stop) => stop.venueId)).size).toBe(seeded.length);
      }
      expect(routeHasChanged(seeded, seeded)).toBe(false);
      expect(routeHasChanged(seeded, seeded.toReversed())).toBe(routeHasChanged(seeded.toReversed(), seeded));
    }));
  });
});

describe("saving a Plan", () => {
  it("accepts 1 to 10 distinct stops in their order and nothing else, and never throws", async () => {
    const stop = fc.record({ venueId: fc.oneof(londonId, fc.constantFrom("venue-a", "", " ")), venueName: fc.oneof(name, fc.constant("")) });
    await check(fc.property(fc.array(stop, { maxLength: 12 }), (stops) => {
      const clean = cleanCreatePlan({ creatorName: "Sam", startTime: "2027-03-28T19:00:00.000Z", stops });
      const ids = stops.map((row) => row.venueId.trim());
      const acceptable = stops.length >= 1 && stops.length <= 10 && stops.every((row) => row.venueId.trim() && row.venueName.trim())
        && new Set(ids.map((id) => canonicalBundledVenueId(id))).size === ids.length;
      expect(clean !== null).toBe(acceptable);
      if (clean) expect(clean.stops.map((row) => row.venueId)).toEqual(ids);
    }));
    await check(fc.property(fc.anything(), fc.anything(), (stops, other) => {
      const clean = cleanCreatePlan({ creatorName: other, startTime: other, stops, title: other, context: other } as never);
      if (clean) expect(clean.stops.length >= 1 && clean.stops.length <= 10).toBe(true);
    }));
  });
});

describe("the guest draft", () => {
  const text = (max: number) => fc.oneof(fc.string({ maxLength: max }), fc.constantFrom("", "\ud800", "Friday 🍺"));
  const draft = fc.record({
    title: text(60), creatorName: text(30), startTime: fc.constantFrom("", "2027-03-28T01:30", "2027-10-31T01:30"), conciergeQuery: text(60),
    stops: fc.array(fc.record({ venueId: fc.oneof(londonId, nationalId, fc.constant("")), venueName: text(30) }), { maxLength: 10 })
      .map((stops) => stops.map((stop, index) => ({ key: index + 1, ...stop }))),
    entryMode: fc.constantFrom<"manual" | "wizard">("manual", "wizard"),
  });
  const savedAt = fc.integer({ min: Date.UTC(2026, 11, 1), max: Date.UTC(2028, 11, 1) });

  it("comes back as it was written, for 0 to 10 stops, and an edit starts the 24 hours again", async () => {
    await check(fc.property(draft, savedAt, fc.integer({ min: 0, max: DAY_MS - 1 }), (written, now, later) => {
      const storage = memoryStorage();
      const result = writePlanDraftEnvelope(written, "manual", storage, now);
      expect(result).toMatchObject({ v1: true, v2: true });
      const read = readPlanDraftEnvelope(storage, now + later);
      expect(read).toMatchObject({ legacy: false, storageVersion: 2, origin: "manual" });
      expect(read!.draft).toEqual(written);
      expect(read!.draft).toEqual(canonicalPlanDraftForWrite(written, now));
      expect(Date.parse(read!.expiresAt!)).toBe(now + DAY_MS);
      expect(writePlanDraftEnvelope(written, "manual", storage, now + later).envelope!.expiresAt).toBe(new Date(now + later + DAY_MS).toISOString());
    }));
  });

  it("lasts 24 hours to the millisecond: read at 24 h less 1 ms, gone at 24 h, and not read from more than 5 minutes in its own past", async () => {
    await check(fc.property(draft, savedAt, (written, now) => {
      const storage = memoryStorage();
      writePlanDraftEnvelope(written, "manual", storage, now);
      // The dated copy alone. plan.counterexamples holds the undated copy that is written beside it.
      storage.removeItem(PLAN_DRAFT_KEY);
      expect(readPlanDraftEnvelope(storage, now + DAY_MS - 1)).not.toBeNull();
      expect(readPlanDraftEnvelope(storage, now + DAY_MS)).toBeNull();
      expect(readPlanDraftEnvelope(storage, now + DAY_MS + 1)).toBeNull();
      expect(readPlanDraftEnvelope(storage, now - 5 * 60_000)).not.toBeNull();
      expect(readPlanDraftEnvelope(storage, now - 5 * 60_000 - 1)).toBeNull();
      expect(readPlanDraftEnvelope(storage, Number.NaN)).toBeNull();
    }), 500);
  });

  it("answers held by the planner last 24 hours to the millisecond too", async () => {
    await check(fc.property(savedAt, (now) => {
      const storage = memoryStorage() as unknown as Storage;
      expect(writePlanIntakeDraft(createPlanIntakeDraft(), storage, now)).toBe(true);
      expect(PLAN_INTAKE_DRAFT_TTL_MS).toBe(DAY_MS);
      expect(readPlanIntakeDraft(storage, now + DAY_MS - 1)).not.toBeNull();
      expect(readPlanIntakeDraft(storage, now + DAY_MS)).toBeNull();
    }), 500);
  });

  it("is never restored from more than 12 stops, a stop out of order, or text that is not a draft, and never throws", async () => {
    await check(fc.property(fc.integer({ min: 13, max: 40 }), savedAt, (count, now) => {
      const many = draftOf(Array.from({ length: count }, (_, index) => `venue-${index}`));
      const storage = memoryStorage();
      expect(writePlanDraftEnvelope(many, "manual", storage, now)).toEqual({ v1: false, v2: false, envelope: null });
      expect(parsePlanDraftEnvelope(null, JSON.stringify(many), now)).toBeNull();
    }), 200);
    await check(fc.property(fc.oneof(hostileText, fc.json()), fc.oneof(hostileText, fc.json()), savedAt, (v2, v1, now) => {
      const read = parsePlanDraftEnvelope(v2, v1, now);
      if (read) expect(read.draft.stops.map((stop) => stop.key)).toEqual(read.draft.stops.map((_, index) => index + 1));
    }), 4000);
    await check(fc.property(draft, savedAt, fc.nat(9), (written, now, at) => {
      fc.pre(written.stops.length >= 2);
      const envelope = writePlanDraftEnvelope(written, "manual", memoryStorage(), now).envelope!;
      const stops = envelope.draft.stops.map((stop, index) => (index === at % written.stops.length ? { ...stop, key: stop.key + 1 } : stop));
      expect(parsePlanDraftEnvelope(JSON.stringify({ ...envelope, draft: { ...envelope.draft, stops } }), null, now)).toBeNull();
    }), 500);
  });
});

describe("start a Plan from pubs, and carry pubs from the map", () => {
  const picked = (max: number) => fc.uniqueArray(londonId, { minLength: 1, maxLength: max }).map((ids) => ids.map((id, index) => ({ id, name: `Pub ${index + 1}` })));

  it("starts a draft with the pubs in their order, up to 10", async () => {
    await check(fc.property(picked(10), (stops) => {
      localStorage.clear();
      sessionStorage.clear();
      expect(startPlanDraft(stops, () => true)).toBe("started");
      expect(readPlanDraftEnvelope(sessionStorage)!.draft.stops.map((stop) => stop.venueId)).toEqual(stops.map((stop) => stop.id));
    }), 500);
  });

  it("adds map pubs after the held ones with none lost or repeated, and refuses when both sets pass 10", async () => {
    await check(fc.property(picked(10), picked(10), fc.nat(10), (held, fresh, shared) => {
      localStorage.clear();
      sessionStorage.clear();
      const overlap = held.slice(0, shared % (held.length + 1));
      const stops = [...overlap, ...fresh.filter((stop) => !held.some((other) => other.id === stop.id))].slice(0, 10);
      fc.pre(stops.length > 0);
      writePlanDraftEnvelope(draftOf(held.map((stop) => stop.id), { cityId: "london", entryMode: "manual" }), "manual", sessionStorage);
      const heldIds = held.map((stop) => stop.id);
      const stopIds = stops.map((stop) => stop.id);
      const others = heldIds.filter((id) => !stopIds.includes(id));
      const fits = others.length + stops.length <= MAX_PLAN_STOP_COUNT;
      const savedIds = () => readPlanDraftEnvelope(sessionStorage)!.draft.stops.map((stop) => stop.venueId);

      const asked = carryMapPlan(stops, { cityId: "london" });
      if (others.length > 0) {
        expect(asked).toMatchObject({ status: "asks", canAdd: fits });
        expect(savedIds()).toEqual(heldIds);
      }
      const added = carryMapPlan(stops, { cityId: "london", answer: "add" });
      if (fits) {
        expect(added).toEqual({ status: "started" });
        expect(savedIds()).toEqual([...others, ...stopIds]);
        expect(savedIds().length).toBeLessThanOrEqual(MAX_PLAN_STOP_COUNT);
      } else {
        expect(added).toMatchObject({ status: "asks", canAdd: false });
        expect(savedIds()).toEqual(heldIds);
      }
      expect(carryMapPlan(stops, { cityId: "london", answer: "replace" })).toEqual({ status: "started" });
      expect(savedIds()).toEqual(stopIds);
    }), 500);
  });

  it("does not add map pubs to a held plan in another city", async () => {
    await check(fc.property(cityVenue, cityVenue, (home, away) => {
      fc.pre(home.cityId !== away.cityId);
      localStorage.clear();
      sessionStorage.clear();
      writePlanDraftEnvelope(draftOf([home.venueId], { entryMode: "manual" }), "manual", sessionStorage);
      const stops = [{ id: away.venueId, name: "Away" }];
      expect(carryMapPlan(stops, { cityId: away.cityId })).toMatchObject({ status: "asks", canAdd: false });
      expect(carryMapPlan(stops, { cityId: away.cityId, answer: "add" })).toMatchObject({ status: "asks", canAdd: false });
      expect(readPlanDraftEnvelope(sessionStorage)!.draft.stops.map((stop) => stop.venueId)).toEqual([home.venueId]);
    }), 300);
  });
});
