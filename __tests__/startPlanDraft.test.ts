// @vitest-environment jsdom

import { expect, it, onTestFinished, vi } from "vitest";

import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { createPlanIntakeDraft, writePlanIntakeDraft } from "@/lib/planIntake";
import { readPlanOwnerHold, setAsideOwnerPlan } from "@/lib/planOwnerHold";
import { writePlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { carryMapPlan, startPlanDraft } from "@/lib/startPlanDraft";
import { planPubCity } from "@/lib/venuePlanDoor";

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
  expect(startPlanDraft([{ id: "venue-11iolkd", name: "The Lemon Tree" }], confirmReplace, { cityId: "london" })).toBe("withheld");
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

it("keeps a named pint on the map and clears it when the user switches to coffee", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  const picked = [{ id: "venue-11iolkd", name: "The Lemon Tree" }];
  writePlanDraftEnvelope({
    cityId: "london", title: "", creatorName: "", startTime: "", conciergeQuery: "", entryMode: "manual",
    explicitNightContext: { zeroProof: true, drinkCategory: "alcohol-free" },
    stops: [{ key: 1, venueId: picked[0]!.id, venueName: picked[0]!.name }],
  }, "manual", sessionStorage);
  carryMapPlan(picked, { cityId: "london", drinkCategory: "beer", beerId: "guinness" });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext).toMatchObject({ drinkCategory: "beer", beerId: "guinness", zeroProof: false });
  carryMapPlan(picked, { cityId: "london", drinkCategory: "coffee" });
  const coffee = readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext;
  expect(coffee?.drinkCategory).toBe("coffee");
  expect(coffee?.beerId).toBeFalsy();
  expect(coffee?.drinkServing).toBeFalsy();
});

it("in a new tab, keeps the device's plan answers and never mixes two cities", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  const intake = createPlanIntakeDraft();
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, area: "soho", groupSize: 8 } }, localStorage);
  expect(writePlanRouteDraftEnvelope({
    anchorVenueId: null, anchorSource: null, outcome: "unanchored", alternatives: [], nightContext: null, routeTotals: null, transportBasis: null,
    planningConfidence: null, warnings: [], groundingProof: null, operationKey: null, routeRevision: null, routeStale: false,
    stops: [{ key: 1, venueId: "venue-11iolkd", venueName: "The Lemon Tree", alternatives: [] }],
  }, "manual", localStorage).v2).toBe(true);
  const london = [{ id: "venue-12ino21", name: "The Dolphin Tavern" }];
  const manchester = [{ id: "venue-man-1", name: "Manchester pub" }];

  expect(carryMapPlan(london, { cityId: "london" })).toMatchObject({ status: "asks", canAdd: true });
  expect(carryMapPlan(manchester, { cityId: "manchester" })).toMatchObject({ status: "asks", canAdd: false });

  expect(carryMapPlan(manchester, { cityId: "manchester", answer: "replace" }).status).toBe("started");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    cityId: "manchester", stops: [{ venueName: "Manchester pub" }], requestIntake: { answers: { area: null, groupSize: 8 } },
  });
});

it("keeps the city of a national pub when the map offers another stop", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  const yates = { id: "venue-uk-n6449327779", name: "Yates" };
  const cityId = planPubCity(yates.id, 53.47852, -2.23811) ?? "london";
  expect(startPlanDraft([yates], () => true, { cityId })).toBe("started");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.cityId).toBe("manchester");
  const leeds = [{ id: "venue-lds-1igp0ra", name: "The Unicorn Inn" }];
  expect(carryMapPlan(leeds, { cityId: "leeds", answer: "add" })).toMatchObject({ status: "asks", canAdd: false });
  expect(savedStops()).toEqual(["Yates"]);
  const nearby = [{ id: "venue-mcr-iy010v", name: "Grove Alehouse" }];
  expect(carryMapPlan(nearby, { cityId: "manchester", answer: "add" }).status).toBe("started");
  expect(savedStops()).toEqual(["Yates", "Grove Alehouse"]);
});

it("drops the old suggested place name when replacing London stops with Dublin pubs", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  writePlanDraftEnvelope({
    cityId: "london", title: "Sunday in Piccadilly & Soho", startTime: "2026-12-27T19:00",
    creatorName: "", conciergeQuery: "", entryMode: "manual", explicitNightContext: { nightArea: "piccadilly-soho" },
    stops: [{ key: 1, venueId: "venue-1bz7oic", venueName: "The Harp" }],
  }, "manual", sessionStorage);
  const picked = [{ id: "venue-ie-n1300613610", name: "Dame Tavern" }];
  expect(carryMapPlan(picked, { cityId: "london" })).toMatchObject({ status: "asks", canAdd: false });
  carryMapPlan(picked, { cityId: "london", answer: "replace" });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.title).toBe("");
});

it("keeps the chosen one-pub meeting time, and leaves existing work alone on cancellation", () => {
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  savePlan("Other pub");
  const stop = [{ id: "venue-1yd70c7", name: "The Lamb" }];
  expect(startPlanDraft(stop, () => false, { cityId: "london", startTime: "2026-12-27T19:45" })).toBe("kept");
  expect(savedStops()).toEqual(["Other pub"]);
  expect(startPlanDraft(stop, () => true, { cityId: "london", startTime: "2026-12-27T19:45" })).toBe("started");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    title: "Sunday at The Lamb", startTime: "2026-12-27T19:45", stops: [{ venueId: "venue-1yd70c7" }],
  });
  expect(startPlanDraft(stop, () => true, { cityId: "london", title: "Meet at The Lamb" })).toBe("started");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    title: "Meet at The Lamb", startTime: "", stops: [{ venueId: "venue-1yd70c7" }],
  });
});

it("keeps selected friends out of browser storage, binds them only to this owner's draft and carries their London date", async () => {
  const { startFriendPlan, friendInviteList, bindFriendInvites } = await import("@/lib/friendPlanHandoff");
  const { DEFAULT_NIGHT_PROFILE_INPUT } = await import("@/lib/nightProfile");
  onTestFinished(() => { localStorage.clear(); sessionStorage.clear(); });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-08T15:00:00Z"));
  onTestFinished(() => { vi.useRealTimers(); });
  const day = "2027-01-08";
  const friends = [{ handle: "private_friend", source: { kind: "free" as const, day, mine: crypto.randomUUID(), theirs: crypto.randomUUID() } }];
  const input = {
    accountId: "private_owner", viewer: "host", day, time: "19:15", area: "brixton" as const, friends,
    preferences: { ...DEFAULT_NIGHT_PROFILE_INPUT.context, groupSize: 6, budgetLimitPence: 1800, zeroProof: true, accessibility: ["step-free"] },
  };
  savePlan("Owner's pub");
  expect(startFriendPlan(input, () => false)).toBe("kept");
  expect(savedStops()).toEqual(["Owner's pub"]);
  expect(startFriendPlan(input, () => true)).toBe("started");
  const draft = readPlanDraftEnvelope(sessionStorage)?.draft;
  expect(draft).toMatchObject({
    cityId: "london", entryMode: "manual", startTime: day + "T19:15", stops: [],
    explicitNightContext: { nightArea: "brixton", zeroProof: true, accessibility: ["step-free"] },
    requestIntake: { answers: { groupSize: 2, budgetLimitPence: 1800 } },
  });
  const key = draft?.friendDraftKey;
  expect(key).toBeTruthy();
  for (const forbidden of ["private_friend", "private_owner", friends[0]!.source.theirs]) {
    expect(JSON.stringify([sessionStorage, localStorage])).not.toContain(forbidden);
  }
  expect(friendInviteList({ draftKey: key }, input.accountId, "host")?.friends).toEqual(friends);
  expect(friendInviteList({ draftKey: key }, "another", "host")).toBeNull();
  expect(friendInviteList({ draftKey: key }, input.accountId, "another")).toBeNull();
  bindFriendInvites(key, input.accountId, "night-1");
  expect(friendInviteList({ draftKey: key }, input.accountId, "host")).toBeNull();
  expect(friendInviteList({ planId: "night-2" }, input.accountId, "host")).toBeNull();
  expect(friendInviteList({ planId: "night-1" }, input.accountId, "host")?.friends).toEqual(friends);
});
