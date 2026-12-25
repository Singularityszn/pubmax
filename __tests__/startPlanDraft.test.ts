// @vitest-environment jsdom

import { expect, it, onTestFinished, vi } from "vitest";

import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { readPlanOwnerHold, setAsideOwnerPlan } from "@/lib/planOwnerHold";
import { carryMapPlan, startPlanDraft } from "@/lib/startPlanDraft";

const savePlan = (venueName: string) => writePlanDraftEnvelope({
  title: "", creatorName: "", startTime: "", conciergeQuery: "", entryMode: "manual",
  stops: [{ key: 1, venueId: "venue-owner", venueName }],
}, "manual", sessionStorage);
const savedStops = () => readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueName);

it("never writes over a signed-out owner's plan that a full browser could not move", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); setAsideOwnerPlan(localStorage, sessionStorage, "user-a", true); });
  savePlan("Owner's pub");
  const before = { ...sessionStorage };
  const full = { getItem: () => null, removeItem: () => undefined, setItem: () => { throw new DOMException("Storage is full", "QuotaExceededError"); } };
  setAsideOwnerPlan(full, sessionStorage, "user-a", true);
  expect(readPlanOwnerHold().withheld).toBe(true);

  const confirmReplace = vi.fn(() => true);
  expect(startPlanDraft([{ id: "venue-11iolkd", name: "The Lemon Tree" }], confirmReplace)).toBe("withheld");
  expect(confirmReplace).not.toHaveBeenCalled();
  expect({ ...sessionStorage }).toEqual(before);
  expect(savedStops()).toEqual(["Owner's pub"]);
});

it("keeps an unfinished plan's name and time, and asks before it drops a pub", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  writePlanDraftEnvelope({
    cityId: "london", title: "Friday", creatorName: "", startTime: "2027-01-08T19:00", conciergeQuery: "", entryMode: "manual",
    stops: [{ key: 1, venueId: "venue-held", venueName: "Held pub" }],
  }, "manual", sessionStorage);
  const picked = [{ id: "venue-11iolkd", name: "The Lemon Tree" }];

  expect(carryMapPlan(picked, { cityId: "london" })).toEqual({ status: "asks", others: [{ id: "venue-held", name: "Held pub" }], canAdd: true });
  expect(savedStops()).toEqual(["Held pub"]);

  expect(carryMapPlan(picked, { cityId: "london", answer: "add" }).status).toBe("started");
  expect(savedStops()).toEqual(["Held pub", "The Lemon Tree"]);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ title: "Friday", startTime: "2027-01-08T19:00" });

  expect(carryMapPlan(picked, { cityId: "london", answer: "replace" }).status).toBe("started");
  expect(savedStops()).toEqual(["The Lemon Tree"]);
});
