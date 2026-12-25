import { describe, expect, it } from "vitest";
import {
  parsePlanPushBinding, planPushDelivers, serialisePlanPushBinding, transitionPlanPushBinding, transitionPlanPushSession,
  type PlanPushBinding, type PlanPushBindingEvent, type PlanPushSession,
} from "@/lib/planPushLifecycle";

const binding = (phase: PlanPushBinding["phase"], extra: Partial<PlanPushBinding> = {}): PlanPushBinding =>
  ({ phase, token: "fake-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", sequence: 5, ...extra });
const ready = (generations: Array<[string, number]> = []): PlanPushSession =>
  ({ phase: "ready", userId: "fake-a", sessionId: "fake-session-a", generations: new Map(generations) });

describe("transitionPlanPushBinding", () => {
  const attempt = { token: "fake-token", userId: "fake-a", sequence: 5 };
  it.each<[string, PlanPushBinding | null, PlanPushBindingEvent, PlanPushBinding | null]>([
    ["a first opt-in stays off until confirmed", null, { type: "registration-started", platform: "ios", sessionId: "fake-session-a", ...attempt }, binding("off")],
    ["a re-sent token keeps delivering while it renews", binding("on", { sequence: 1 }), { type: "registration-started", platform: "ios", sessionId: "fake-session-a", ...attempt }, binding("renewing")],
    ["a confirmed attempt turns alerts on", binding("off"), { type: "registration-confirmed", ...attempt }, binding("on")],
    ["a release keeps the token and moves its sequence", binding("on"), { type: "release-started", sequence: 9 }, binding("on", { sequence: 9 })],
    ["a confirmed release in the same session turns alerts off", binding("on"), { type: "release-confirmed", keep: true, ...attempt }, binding("off")],
    ["a confirmed release on departure forgets the binding", binding("on"), { type: "release-confirmed", keep: false, ...attempt }, null],
    ["a rotated token renews an enabled binding", binding("on"), { type: "token-rotated", token: "fake-new" }, binding("renewing", { token: "fake-new" })],
    ["a deleted account forgets its binding", binding("on"), { type: "account-deleted", userId: "fake-a" }, null],
  ])("%s", (_name, from, event, expected) => {
    expect(transitionPlanPushBinding(from, event)).toEqual(expected);
  });

  it.each<[string, PlanPushBinding | null, PlanPushBindingEvent]>([
    ["a confirmation after a newer write", binding("off", { sequence: 6 }), { type: "registration-confirmed", ...attempt }],
    ["a confirmation for another token", binding("off", { token: "fake-other" }), { type: "registration-confirmed", ...attempt }],
    ["a confirmation for another account", binding("off", { userId: "fake-b" }), { type: "registration-confirmed", ...attempt }],
    ["a confirmation without a binding", null, { type: "registration-confirmed", ...attempt }],
    ["a release confirmation after a newer write", binding("on", { sequence: 6 }), { type: "release-confirmed", keep: true, ...attempt }],
    ["a rotation after opt-out", binding("off"), { type: "token-rotated", token: "fake-new" }],
    ["another account's deletion", binding("on"), { type: "account-deleted", userId: "fake-b" }],
  ])("refuses %s", (_name, from, event) => {
    expect(transitionPlanPushBinding(from, event)).toBe(from);
  });
});

describe("transitionPlanPushSession", () => {
  it("records a confirmed generation only for its own session", () => {
    const session = ready();
    const confirmed = { type: "generation-confirmed", userId: "fake-a", token: "fake-token", generation: 3 } as const;
    expect(transitionPlanPushSession(session, { ...confirmed, sessionId: "fake-session-a" })).toEqual(ready([["fake-token", 3]]));
    expect(transitionPlanPushSession(session, { ...confirmed, sessionId: "fake-session-b" })).toBe(session);
    expect(transitionPlanPushSession(session, { ...confirmed, sessionId: "fake-session-a", userId: "fake-b" })).toBe(session);
    const unready: PlanPushSession = { phase: "unready", userId: "fake-a", sessionId: "fake-session-a" };
    expect(transitionPlanPushSession(unready, { ...confirmed, sessionId: "fake-session-a" })).toBe(unready);
  });
});

describe("stored Plan push binding", () => {
  it.each([
    [{ enabled: true }, "on"],
    [{ enabled: true, registered: true }, "on"],
    [{ enabled: true, registered: false }, "renewing"],
    [{ enabled: false, registered: true }, "off"],
  ] as const)("reads %o as %s and writes it back the same way", (flags, phase) => {
    const parsed = parsePlanPushBinding({ token: "fake-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", sequence: 5, ...flags });
    expect(parsed?.phase).toBe(phase);
    expect(parsePlanPushBinding(JSON.parse(serialisePlanPushBinding(parsed!)))).toEqual(parsed);
  });

  it("delivers only in its own account and session, and not while off", () => {
    expect(planPushDelivers(binding("renewing"), "fake-a", "fake-session-a")).toBe(true);
    expect(planPushDelivers(binding("off"), "fake-a", "fake-session-a")).toBe(false);
    expect(planPushDelivers(binding("on"), "fake-a", "fake-session-b")).toBe(false);
    expect(planPushDelivers(binding("on"), "fake-b", "fake-session-a")).toBe(false);
  });
});
