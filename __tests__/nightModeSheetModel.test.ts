import { describe, expect, it } from "vitest";

import {
  deriveNightModeSheetRouteModel,
  type NightModeSheetRouteModel,
  type VenueCoord,
} from "@/components/night/nightModeSheetModel";
import type { CrewMemberDTO } from "@/lib/crew";
import type { PlanGetInReportDTO, PlanGetInStopDTO } from "@/lib/planGetIn";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { LastPintDecision } from "@/lib/tfl";

const NOW = "2026-08-30T20:00:00.000Z";

const stops: PlanStopDTO[] = [
  { venueId: "venue-a", venueName: "The First", position: 0 },
  { venueId: "venue-b", venueName: "The Middle", position: 1 },
  { venueId: "venue-c", venueName: "The Last", position: 2 },
];

const crew: CrewMemberDTO[] = [
  { id: "crew-in", name: "Indoors", status: "in", joinedAt: NOW, updatedAt: NOW },
  {
    id: "crew-way",
    name: "On the way",
    status: "on_the_way",
    joinedAt: NOW,
    updatedAt: NOW,
  },
  { id: "crew-here", name: "Here", status: "here", joinedAt: NOW, updatedAt: NOW },
  {
    id: "crew-late",
    name: "Late",
    status: "running_late",
    joinedAt: NOW,
    updatedAt: NOW,
  },
];

const plan: PlanState = {
  plan: {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Model night",
    startTime: NOW,
    createdAt: NOW,
    routeRevision: 1,
    status: "active",
  },
  stops,
  crew,
};

const middleSignal: PlanGetInStopDTO = {
  position: 1,
  venueId: "venue-b",
  venueName: "The Middle",
  busyness: {
    level: "busy",
    label: "Busy",
    source: "typical-pattern",
    isEstimate: true,
    isOpen: "unknown",
    explanation: "Typical Saturday night estimate.",
  },
  getIn: {
    fit: "uncertain",
    label: "Could be tight",
    reason: "Group fit is uncertain.",
    confidence: "unknown",
  },
  booking: {
    available: false,
    label: "Booking link unavailable",
    href: null,
  },
};

const report: PlanGetInReportDTO = {
  groupSize: crew.length,
  generatedAt: NOW,
  stops: [middleSignal],
};

const coords: VenueCoord[] = [
  {
    id: "venue-a",
    name: "The First",
    lat: 51.499,
    lng: -0.1,
    cheapestPrice: 5,
    kind: "pub",
  },
  {
    id: "venue-b",
    name: "The Middle",
    lat: 51.5,
    lng: -0.1,
    cheapestPrice: 6,
    kind: "pub",
  },
  {
    id: "venue-c",
    name: "The Last",
    lat: 51.501,
    lng: -0.1,
    cheapestPrice: 7,
    kind: "pub",
  },
  {
    id: "venue-extra",
    name: "One More",
    lat: 51.502,
    lng: -0.1,
    cheapestPrice: 6.5,
    kind: "pub",
  },
  {
    id: "venue-bar",
    name: "Not a Pint Extension",
    lat: 51.502,
    lng: -0.1,
    cheapestPrice: 12,
    kind: "bar",
  },
];

describe("deriveNightModeSheetRouteModel", () => {
  it("keeps the last arrival as the way home when the final pub was skipped", () => {
    const ending: PlanState = {
      ...plan,
      actions: stops.map(({ venueId, position }) => ({
        id: venueId, venueId, type: position === 2 ? "skipped" : "arrived", stopPosition: position,
        routeRevision: 1, createdAt: NOW, ending: null,
      })),
    };
    const model = deriveNightModeSheetRouteModel({ plan: ending, stopIndex: 2, report, coords, lastTrain: null });
    expect(model.currentCoord?.id).toBe("venue-b");
    expect(model.nextStop).toBeNull();
  });

  it("stays at the last check-in when the pub after it was skipped, and points past the skipped one", () => {
    const at = (type: "arrived" | "skipped", position: number) => ({
      id: `${type}-${position}`, type, stopPosition: position, venueId: stops[position]!.venueId, routeRevision: 1, createdAt: NOW, ending: null,
    });
    const read = (...actions: ReturnType<typeof at>[]) =>
      deriveNightModeSheetRouteModel({ plan: { ...plan, actions }, stopIndex: 2, report, coords, lastTrain: null });
    const model = read(at("arrived", 0), at("skipped", 1));
    expect([model.currentCoord?.id, model.nextStop?.venueId]).toEqual(["venue-a", "venue-c"]);
    expect(read(at("arrived", 1)).nextStop?.venueId).toBe("venue-c");
    expect(read(at("skipped", 0), at("skipped", 1), at("skipped", 2))).toMatchObject({ skippedAll: true, currentStop: null });
  });

  it("takes a late guest to the checked-in pub after the host replaces the next stop", () => {
    const changed: PlanState = {
      ...plan,
      plan: { ...plan.plan, routeRevision: 2 },
      stops: [{ position: 2, venueId: "venue-d", venueName: "Replacement" }, ...stops.slice(0, 2)],
      actions: stops.slice(0, 2).map(({ venueId, position }) => ({
        id: venueId, venueId, type: "arrived", stopPosition: position, routeRevision: 1, createdAt: NOW, ending: null,
      })),
    };
    for (const stopIndex of [0, 2]) {
      const model = deriveNightModeSheetRouteModel({ plan: changed, stopIndex, report, coords, lastTrain: null });
      expect(model.currentStop?.venueId).toBe("venue-b");
      expect(model.currentCoord?.id).toBe("venue-b");
      expect(model.nextStop?.venueId).toBe("venue-d");
    }
  });

  it.each([true, false])("starts the way home at the pub where it was asked for, after the host removes that pub (host: %s)", (isHost) => {
    const removed: PlanState = {
      ...plan, stops: stops.slice(0, 2),
      actions: [{ id: "b", type: "arrived", stopPosition: 1, venueId: "venue-b", routeRevision: 1, createdAt: NOW, ending: null }],
    };
    const saved = { venueId: "venue-c", venueName: "The Last" };
    const model = deriveNightModeSheetRouteModel({
      plan: removed, stopIndex: 1, report, coords, leaving: { isHost, getHome: isHost, saved },
      lastTrain: { venueId: "venue-c", data: { station: { name: "Bank" } } },
    });
    expect(model).toMatchObject({ currentStop: { venueId: "venue-b" }, leavingFrom: saved, placeCoord: { id: "venue-c" }, currentTrain: { station: { name: "Bank" } } });
  });

  it.each(["venue-aihlwx", "venue-7qifhm"])("resolves historical stops and a %s train tag without changing stop IDs", (trainVenueId) => {
    const historical = {
      ...plan,
      stops: stops.map((stop) => stop.position === 1 ? { ...stop, venueId: "venue-aihlwx" } : stop),
    };
    const canonicalCoords = coords.map((venue) => venue.id === "venue-b" ? { ...venue, id: "venue-7qifhm" } : venue);
    const train = { station: { name: "London Bridge" } };
    const next = deriveNightModeSheetRouteModel({ plan: historical, report: null, stopIndex: 0, coords: canonicalCoords, lastTrain: null });
    expect(next.nextStop?.venueId).toBe("venue-aihlwx");
    expect(next.nextCoord?.id).toBe("venue-7qifhm");
    expect(next.nextStopWalkMinutes).toBeGreaterThan(0);
    const current = deriveNightModeSheetRouteModel({
      plan: historical,
      report: { ...report, stops: [{ ...middleSignal, venueId: "venue-7qifhm" }] },
      stopIndex: 1,
      coords: canonicalCoords,
      lastTrain: { venueId: trainVenueId, data: train },
    });
    expect(current.currentStop?.venueId).toBe("venue-aihlwx");
    expect(current.currentCoord?.id).toBe("venue-7qifhm");
    expect(current.currentSignal?.venueId).toBe("venue-7qifhm");
    expect(current.currentTrain).toEqual(train);
    expect(current.keepGoingExtensions.map((venue) => venue.id)).toEqual(["venue-extra"]);
    expect(historical.stops[1]?.venueId).toBe("venue-aihlwx");
  });

  it("derives current route section from canonical plan and feed state", () => {
    const model: NightModeSheetRouteModel = deriveNightModeSheetRouteModel({
      plan,
      report,
      stopIndex: 1,
      coords,
      lastTrain: {
        venueId: "venue-b",
        data: {
          station: { name: "Clapham Common" },
          decision: { leaveByIso: "2026-08-30T22:45:00.000Z" } as LastPintDecision,
        },
      },
    });

    expect({
      cursor: model.cursor,
      currentStop: model.currentStop?.venueId ?? null,
      nextStop: model.nextStop?.venueId ?? null,
      currentSignal: model.currentSignal?.venueId ?? null,
      currentCoord: model.currentCoord?.id ?? null,
      nextStopWalkMinutes: model.nextStopWalkMinutes,
      keepGoingExtensions: model.keepGoingExtensions.map((venue) => venue.id),
      currentTrainStation: model.currentTrain?.station?.name ?? null,
      arrived: model.arrived.map((member) => member.id),
    }).toEqual({
      cursor: 1,
      currentStop: "venue-b",
      nextStop: "venue-c",
      currentSignal: "venue-b",
      currentCoord: "venue-b",
      nextStopWalkMinutes: 2,
      keepGoingExtensions: ["venue-extra"],
      currentTrainStation: "Clapham Common",
      arrived: ["crew-way", "crew-here"],
    });
  });

  it("rejects last-train state from a previous Crawl Stop", () => {
    const model = deriveNightModeSheetRouteModel({
      plan,
      report,
      stopIndex: 1,
      coords,
      lastTrain: {
        venueId: "venue-a",
        data: { station: { name: "Stale station" } },
      },
    });

    expect(model.currentStop?.venueId).toBe("venue-b");
    expect(model.currentTrain).toBeNull();
  });
});
