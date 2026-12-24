// @vitest-environment jsdom

import { expect, it, onTestFinished, vi } from "vitest";

import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { readPlanOwnerHold, setAsideOwnerPlan } from "@/lib/planOwnerHold";
import { startPlanDraft } from "@/lib/startPlanDraft";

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
