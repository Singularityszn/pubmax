import { describe, expect, it } from "vitest";

import {
  IDLE_PLAN_CONTINUATION,
  PLAN_CONTINUATION_MAX_AGE_MS,
  parsePlanContinuation,
  serializePlanContinuation,
  transitionPlanContinuation,
  type PlanContinuation,
  type PlanContinuationEvent,
} from "@/lib/planActionContinuation";

const at = 1_000;
const tap = { at, id: "11111111-1111-4111-8111-111111111111" };
const waiting = (path: string): PlanContinuation => ({ phase: "awaiting_sign_in", ...tap, path });
const ready = (path: string, userId = "a"): PlanContinuation => ({ phase: "ready", userId, ...tap, path });
const awaitingSave: PlanContinuation = { phase: "awaiting_save", userId: "a", at };
const awaitingShare: PlanContinuation = { phase: "awaiting_share", userId: "a", at, planId: "p1" };

describe("transitionPlanContinuation", () => {
  it.each<[string, PlanContinuation, PlanContinuationEvent, PlanContinuation]>([
    ["sign-in readies the tapped Save", waiting("/plan"), { type: "signed_in", userId: "a" }, ready("/plan")],
    ["returning to the composer awaits the save", ready("/plan"), { type: "returned", userId: "a", path: "/plan", id: tap.id }, awaitingSave],
    ["returning to a saved Plan awaits the share", ready("/plan/p1"), { type: "returned", userId: "a", path: "/plan/p1", id: tap.id }, awaitingShare],
    ["saving after the return awaits the share", awaitingSave, { type: "saved", userId: "a", planId: "p1" }, awaitingShare],
    ["saving a ready composer action awaits the share", ready("/plan"), { type: "saved", userId: "a", planId: "p1" }, awaitingShare],
    ["sharing the saved Plan completes it", awaitingShare, { type: "shared", userId: "a", planId: "p1" }, IDLE_PLAN_CONTINUATION],
    ["sharing a ready Send completes it", ready("/plan/p1"), { type: "shared", userId: "a", planId: "p1" }, IDLE_PLAN_CONTINUATION],
    ["a save that needs a handle lets the handle claim show", awaitingSave, { type: "claiming_handle", userId: "a" }, IDLE_PLAN_CONTINUATION],
  ])("%s", (_name, state, event, next) => {
    expect(transitionPlanContinuation(state, event)).toEqual(next);
  });

  it.each<[string, PlanContinuation, PlanContinuationEvent]>([
    ["another account cannot return", ready("/plan"), { type: "returned", userId: "b", path: "/plan", id: tap.id }],
    ["another ticket cannot return", ready("/plan"), { type: "returned", userId: "a", path: "/plan", id: "other" }],
    ["another page cannot return", ready("/plan"), { type: "returned", userId: "a", path: "/plan/p1", id: tap.id }],
    ["a spent ticket cannot return twice", awaitingSave, { type: "returned", userId: "a", path: "/plan", id: tap.id }],
    ["a Send cannot be bound to a new save", ready("/plan/p1"), { type: "saved", userId: "a", planId: "p2" }],
    ["another account cannot save", awaitingSave, { type: "saved", userId: "b", planId: "p1" }],
    ["sharing another Plan changes nothing", awaitingShare, { type: "shared", userId: "a", planId: "p2" }],
    ["an unsaved Plan cannot be shared", awaitingSave, { type: "shared", userId: "a", planId: "p1" }],
    ["signing in twice changes nothing", ready("/plan"), { type: "signed_in", userId: "b" }],
    ["nothing tapped stays idle", IDLE_PLAN_CONTINUATION, { type: "saved", userId: "a", planId: "p1" }],
    ["another account cannot drop the save", awaitingSave, { type: "claiming_handle", userId: "b" }],
  ])("%s", (_name, state, event) => {
    expect(transitionPlanContinuation(state, event)).toBe(state);
  });
});

describe("plan continuation storage", () => {
  it.each([ready("/plan"), ready("/plan/p1"), awaitingSave, awaitingShare])("reads back $phase for its own account", (state) => {
    expect(parsePlanContinuation(serializePlanContinuation(state), "a", at)).toEqual(state);
  });

  it("is idle for another account, after it expires and when broken", () => {
    const raw = serializePlanContinuation(ready("/plan"));
    expect(parsePlanContinuation(raw, "b", at)).toBe(IDLE_PLAN_CONTINUATION);
    expect(parsePlanContinuation(raw, "a", at + PLAN_CONTINUATION_MAX_AGE_MS + 1)).toBe(IDLE_PLAN_CONTINUATION);
    expect(parsePlanContinuation(raw, "a", at - 1)).toBe(IDLE_PLAN_CONTINUATION);
    expect(parsePlanContinuation("{", "a", at)).toBe(IDLE_PLAN_CONTINUATION);
    expect(serializePlanContinuation(IDLE_PLAN_CONTINUATION)).toBeNull();
  });
});
