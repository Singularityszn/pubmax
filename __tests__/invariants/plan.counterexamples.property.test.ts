// @vitest-environment jsdom

/**
 * Every invariant here is BROKEN on origin/main: each test states the rule and fails with a counterexample.
 * The title says whether a real caller can reach it. The file is red on purpose. It is proof, not a suite to keep.
 */

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { evaluateOpenState, localClock, openStateAtClock } from "@/lib/busyness";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { seedCrawlState } from "@/lib/crawlSeed";
import { minutesUntilClose } from "@/lib/lastOrders";
import { parseLastOrdersHoursPack } from "@/lib/lastOrdersList";
import { londonWallClockDate, londonWallParts } from "@/lib/londonWallTime";
import { merseyrail } from "@/lib/merseyrail";
import { metrolink } from "@/lib/metrolink";
import { parseOsmOpeningHours, readOsmOpeningHours } from "@/lib/osmOpeningHours";
import {
  appendMapPubToManualDraft, PLAN_DRAFT_KEY, planDraftCityId, readPlanDraftEnvelope, writePlanDraftEnvelope, type StoredPlanDraft,
} from "@/lib/planDraft";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { moveItem } from "@/lib/planStopReorder";
import { stopEventChips } from "@/lib/planWhatsOn";
import { sptSubway } from "@/lib/sptSubway";
import { carryMapPlan, startPlanDraft } from "@/lib/startPlanDraft";
import { tflTimetableApplies } from "@/lib/tflTimetableDays";
import type { WhatsOnRow } from "@/lib/whatsOn";

import { check, listPublicData, readPublicJson } from "./invariantRun";
import {
  bankHolidaysEnglandWales, eachHour, hostWallDate, londonWall, nextInstantOfClock, summerTimeStarts, wallOn,
} from "./londonOracle";

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const draftOf = (venueIds: readonly string[], extra: Partial<StoredPlanDraft> = {}): StoredPlanDraft => ({
  title: "", creatorName: "", startTime: "", conciergeQuery: "",
  stops: venueIds.map((venueId, index) => ({ key: index + 1, venueId, venueName: `Pub ${index + 1}` })), ...extra,
});
const lastOrders = () => parseLastOrdersHoursPack(readPublicJson("last_orders", "london_hours.json"))!.pubs;

describe("TIME: opening hours on the night the clocks go forward", () => {
  // Minimal: minutesUntilClose("Sa 18:00-01:00", 2027-03-27T23:45Z) gives 15 minutes left. The pub has 75.
  // londonWallClockInstant (lib/lastOrders.ts:249) answers a time the clocks skip with a candidate an hour early.
  it("REACHABLE on 27 March 2027: a close between 01:00 and 01:59 is real minutes to the change, not up to an hour short", async () => {
    const change = summerTimeStarts(2027);
    await check(fc.property(fc.integer({ min: 60, max: 119 }), fc.integer({ min: 0, max: 239 }), (close, sinceNine) => {
      const now = Date.UTC(2027, 2, 27, 21) + sinceNine * MINUTE;
      expect(minutesUntilClose(`Sa 18:00-${clock(close)}`, new Date(now)))
        .toEqual({ state: "open", minutesLeft: (change - now) / MINUTE, closesAt: clock(close) });
    }));
  });

  it("REACHABLE on 27 March 2027: no published London row counts down to a close before the clock can show it", () => {
    const now = Date.UTC(2027, 2, 27, 23, 30);
    const short = lastOrders().flatMap((pub) => {
      const answer = minutesUntilClose(pub.openingHours, new Date(now));
      if (answer.state !== "open") return [];
      const real = (nextInstantOfClock(now, answer.closesAt) - now) / MINUTE;
      return answer.minutesLeft === real ? [] : [`${pub.venueId} ${pub.name}: ${pub.openingHours} shows ${answer.minutesLeft} min, has ${real}`];
    });
    expect({ rows: short.length, first: short.slice(0, 3) }).toEqual({ rows: 0, first: [] });
  });

  // lib/busyness.ts reads the wall clock and lib/lastOrders.ts reads instants, so they part in a changed hour.
  it("REACHABLE on both 2027 change nights: the two open-state readers give one answer for every published London row", () => {
    const read = lastOrders().map((pub) => ({ pub, hours: parseOsmOpeningHours(pub.openingHours) }));
    const apart = new Map<string, number>();
    for (const [night, from] of [["2027-03-28", Date.UTC(2027, 2, 28, 0)], ["2027-10-31", Date.UTC(2027, 9, 31, 1)]] as const) {
      for (let instant = from; instant < from + 60 * MINUTE; instant += 5 * MINUTE) {
        const at = localClock(new Date(instant), "Europe/London");
        for (const { pub, hours } of read) {
          const answer = minutesUntilClose(pub.openingHours, new Date(instant));
          if (!hours || answer.state === "unknown") continue;
          if (openStateAtClock(at, hours) !== (answer.state !== "closed")) apart.set(`${night} ${pub.venueId}`, instant);
        }
      }
    }
    const nights = [...apart.keys()].map((key) => key.slice(0, 10));
    expect({ spring: nights.filter((night) => night === "2027-03-28").length, autumn: nights.filter((night) => night === "2027-10-31").length })
      .toEqual({ spring: 0, autumn: 0 });
  });

  it("NOT REACHABLE as a wrong screen (Last orders needs 30 minutes): a pub is open in its last minute", () => {
    expect(minutesUntilClose("Mo 00:00-00:01", new Date("2027-02-01T00:00:00.001Z")).state).toBe("open");
  });

  it("NOT REACHABLE on published rows: a clock that is not a time of day is unread, not a closed day", () => {
    for (const raw of ["Mo-Su 10:00-99:99", "Mo-Su 10:00-23:60", "Mo-Su 30:00-31:00"]) {
      const hours = parseOsmOpeningHours(raw);
      const state = hours ? evaluateOpenState({ now: new Date("2027-02-03T12:00:00Z"), openingHours: hours }) : "unknown";
      expect(state, raw).toBe("unknown");
    }
  });

  it("the evidence for that label: no published hours string holds such a clock (Last orders rows and the London desks)", () => {
    const desks = readPublicJson<{ venues: unknown[][] }>("london_desks", "desks.json").venues
      .flatMap((row) => row.filter((field): field is string => typeof field === "string" && /\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}/.test(field)));
    const strings = [...lastOrders().map((pub) => pub.openingHours), ...desks];
    const bad = strings.filter((raw) => Object.values(readOsmOpeningHours(raw) ?? {}).flat().some((window) => [window!.opens, window!.closes]
      .some((time) => Number(time.split(":")[0]) > 29 || Number(time.split(":")[1]) > 59)));
    expect(strings.length).toBeGreaterThan(3000);
    expect(bad).toEqual([]);
  });
});

describe("TRAIN: last train times on days with no ordinary service", () => {
  const networks = [
    { name: "Glasgow Subway", ride: sptSubway, lat: 55.8609, lng: -4.2514 },
    { name: "Metrolink", ride: metrolink, lat: 53.4794, lng: -2.2453 },
    { name: "Merseyrail", ride: merseyrail, lat: 53.4084, lng: -2.9916 },
  ];

  // Minimal: sptSubway.computeLastRide({ lat: 55.8609, lng: -4.2514, now: 2027-12-25T20:00Z }) shows a 23:00 last train.
  // computeLastRide (lib/staticLastRide.ts:136) picks typicalLast by weekday alone. app/api/last-subway, last-tram and
  // last-merseyrail serve it through lib/lastRideRoute.ts with no holiday check. PR #5873 guarded only the TfL path.
  it("REACHABLE on 25 December and every bank holiday: Glasgow, Manchester and Liverpool show no last train time", () => {
    const shown: string[] = [];
    for (const day of ["2027-12-25", "2027-12-26", "2028-01-01", ...bankHolidaysEnglandWales(2027)]) {
      for (const { name, ride, lat, lng } of networks) {
        const answer = ride.computeLastRide({ lat, lng, now: new Date(`${day}T20:00:00Z`) });
        if (answer.trains.length > 0) shown.push(`${day} ${name} ${answer.trains[0]!.clock}`);
      }
    }
    expect({ shown: shown.length, first: shown.slice(0, 3) }).toEqual({ shown: 0, first: [] });
  });

  // Minimal: tflTimetableApplies(Good Friday 2030, 19 April, 12:00) is true. isBankHoliday returns null after 2029
  // (lib/lastOrders.ts:192) and lib/tflTimetableDays.ts:16 reads null as "not a holiday".
  it("REACHABLE from 19 April 2030: a bank holiday after the calendar ends still has no ordinary timetable", () => {
    const applies = [2030, 2031].flatMap((year) => bankHolidaysEnglandWales(year))
      .filter((day) => tflTimetableApplies(hostWallDate(wallOn(day, 12 * 60))!));
    expect(applies).toEqual([]);
  });

  it("REACHABLE from 1 January 2030: sourced hours still answer after the calendar ends", () => {
    expect(minutesUntilClose("Mo-Su 11:00-23:00", new Date("2030-01-02T12:00:00Z")).state).toBe("open");
  });

  // Fails only on a host whose own clock changes (TZ=Pacific/Auckland: 26 September 2027 02:00 London reads 03:00).
  // Its two callers are server-only (lib/lastTrain.server.ts:634, lib/staticLastRide.ts:136) and production runs in UTC.
  it("NOT REACHABLE in production (UTC host): the London wall-clock Date reads the London hour on any host", () => {
    const wrong = eachHour(Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1))
      .filter((instant) => londonWallClockDate(new Date(instant)).getHours() !== londonWallParts(new Date(instant)).hour)
      .map((instant) => new Date(instant).toISOString());
    expect(wrong).toEqual([]);
    expect(londonWall(Date.UTC(2027, 8, 26, 1)).hour).toBe(2);
  });
});

describe("PLAN: stops, city and the 24 hour draft", () => {
  // Minimal: a draft written at t is read back at t + 24 h. writePlanDraftEnvelope (lib/planDraft.ts:393) writes an
  // undated copy beside the dated one, and parsePlanDraftEnvelope (lib/planDraft.ts:347) falls back to it.
  it("REACHABLE in a tab left open for a day: a guest draft is gone 24 hours after its last edit", async () => {
    await check(fc.property(fc.integer({ min: Date.UTC(2026, 11, 28), max: Date.UTC(2028, 0, 1) }), fc.integer({ min: 0, max: 30 * DAY_MS }), (now, late) => {
      sessionStorage.clear();
      writePlanDraftEnvelope(draftOf(["venue-11iolkd"], { entryMode: "manual" }), "manual", sessionStorage, now);
      expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).not.toBeNull();
      expect(readPlanDraftEnvelope(sessionStorage, now + DAY_MS + late)).toBeNull();
    }), 200);
  });

  // Minimal: one national base pub in Manchester (its id names no city), then a Leeds pub.
  // planDraftCityId (lib/planDraft.ts:66) is null, so lib/planDraft.ts:281 takes the new pub's city as the plan's.
  // startPlanDraft writes no cityId (components/map/inspector/SummonMatesDialog.tsx:274 starts a draft from any map pub).
  it("REACHABLE from a pub with a national id: a Plan that holds a Manchester pub does not take a Leeds pub", () => {
    const [pack] = listPublicData("uk_base", "packs");
    const base = listPublicData("uk_base", "packs", pack!).filter((file) => file.startsWith("53.")).flatMap((file) =>
      readPublicJson<{ pubs: [string, string, string, number, number][] }>("uk_base", "packs", pack!, file).pubs)
      .find((pub) => cityForPoint(pub[3], pub[4]) === "manchester")!;
    const leeds = readPublicJson<{ rows: { id: string; name: string; lat: number; lng: number }[] }>("cities", "leeds", "venues_slim.json").rows[0]!;
    expect(cityForPoint(leeds.lat, leeds.lng)).toBe("leeds");
    const held = draftOf([`venue-uk-${base[0]}`], { entryMode: "manual" });
    expect(planDraftCityId(held)).toBeNull();
    const next = appendMapPubToManualDraft(held, { venueId: leeds.id, venueName: leeds.name, cityId: "leeds" });
    sessionStorage.clear();
    localStorage.clear();
    writePlanDraftEnvelope(held, "manual", sessionStorage);
    const carried = carryMapPlan([{ id: leeds.id, name: leeds.name }], { cityId: "leeds", answer: "add" });
    expect({ appended: next.stops.length, carried: carried.status, cities: [cityForPoint(base[3], base[4]), cityForPoint(leeds.lat, leeds.lng)] })
      .toEqual({ appended: 1, carried: "asks", cities: ["manchester", "leeds"] });
  });

  // Minimal: 11 stops. parseStoredPlanDraft (lib/planDraft.ts:207) refuses more than 12, not more than 10.
  // Every real caller passes 3 stops at most or checks the count first (components/map/route/MapPlanHandoff.tsx:34),
  // and cleanCreatePlan (lib/plan.ts:228) refuses the save.
  it("NOT REACHABLE by a current caller: a draft never holds more than 10 stops, by restore, start or replace", async () => {
    await check(fc.property(fc.constantFrom(11, 12), (count) => {
      const stops = Array.from({ length: count }, (_, index) => ({ id: `venue-zz9${index}`, name: `Pub ${index + 1}` }));
      sessionStorage.clear();
      localStorage.clear();
      const started = startPlanDraft(stops, () => true);
      const startedCount = readPlanDraftEnvelope(sessionStorage)?.draft.stops.length ?? 0;
      const replaced = carryMapPlan(stops, { cityId: "london", answer: "replace" });
      const replacedCount = readPlanDraftEnvelope(sessionStorage)?.draft.stops.length ?? 0;
      expect({ started, startedCount, replaced: replaced.status, replacedCount })
        .toEqual({ started: "unsaved", startedCount: 0, replaced: "unsaved", replacedCount: 0 });
    }), 2);
  });

  // Minimal: /map?mode=build&pubs=a,a. decodeCrawl (lib/crawlUrl.ts:357) keeps every id.
  // More than 10 stops cannot become a Plan (components/map/route/MapPlanHandoff.tsx:34 and :46). A repeated id is not traced further.
  it("GUARDED at the hand-off for the cap: a shared link gives 10 stops at most and no pub twice", async () => {
    await check(fc.property(fc.array(fc.constantFrom("venue-zz9a", "venue-zz9b", "venue-zz9c"), { minLength: 2, maxLength: 14 }), (ids) => {
      const read = seedCrawlState(`mode=build&pubs=${ids.join(",")}`).builtIds;
      expect(new Set(read).size).toBe(read.length);
      expect(read.length).toBeLessThanOrEqual(MAX_PLAN_STOP_COUNT);
    }));
  });

  // Minimal: moveItem([], NaN, NaN) is [undefined]. Its two callers pass indexes of real cards
  // (components/plan/PlanManualStops.tsx:84, components/plan/PlanComposer.tsx:3059).
  it("NOT REACHABLE: a move makes no stop out of nothing, for an index that is not a number", () => {
    expect(moveItem([], Number.NaN, Number.NaN)).toEqual([]);
  });
});

describe("SORT: the event chip on a Plan stop", () => {
  // Minimal: three quiz rows for one pub, one with an end and no start. The comparator at lib/planWhatsOn.ts:114
  // subtracts Date.parse("") and returns NaN, so the row order from /api/whats-on picks the chip.
  // Not confirmed on live rows: this session has no network. Caller: components/plan/PlanRoute.tsx:134.
  it("REACHABLE in principle: the chip is the earliest event of the top kind, in any order of rows", () => {
    const now = Date.UTC(2027, 1, 3, 17);
    const row = (id: string, times: Partial<WhatsOnRow>): WhatsOnRow => ({
      id, venueId: "venue-11iolkd", placeName: "The Lemon Tree", kind: "quiz", title: "Quiz", source: "venue",
      observedAt: new Date(now - 60 * MINUTE).toISOString(), confidence: "high", ...times,
    } as unknown as WhatsOnRow);
    const late = row("late", { startsAt: "2027-02-03T21:00:00.000Z" });
    const untimed = row("untimed", { endsAt: "2027-02-03T23:00:00.000Z", listedWindow: "tonight" } as Partial<WhatsOnRow>);
    const early = row("early", { startsAt: "2027-02-03T19:00:00.000Z" });
    const orders = [[late, untimed, early], [early, untimed, late], [untimed, late, early], [late, early, untimed]];
    const heroes = orders.map((rows) => stopEventChips(rows, ["venue-11iolkd"], "2027-02-03T18:30:00.000Z", now).get("venue-11iolkd")?.rowId);
    expect(heroes).toEqual(["early", "early", "early", "early"]);
  });
});
