import { describe, expect, it } from "vitest";

import {
  parseOutingSteps,
  serializeOutingSteps,
  transitionOutingSteps,
  type OutingStepsSample,
  type OutingStepsState,
} from "@/lib/outingSteps";

const T0 = Date.UTC(2026, 10, 14, 19, 0);
const OFF: OutingStepsState = { phase: "off" };
const S = "11111111-1111-4111-8111-111111111111";
const android = (counter: number | null, bootCount = 7, continuous = true): OutingStepsSample => ({ platform: "android", counter, bootCount, continuous });
const ios = (steps: number): OutingStepsSample => ({ platform: "ios", steps });

function startAndroid(counter: number | null = 10_000) {
  return transitionOutingSteps(OFF, { type: "start", planId: "p1", owner: "acct-a", session: S, at: T0, sample: android(counter, 7, false) });
}

function sample(state: OutingStepsState, at: number, value: OutingStepsSample) {
  return transitionOutingSteps(state, { type: "sample", session: S, at, sample: value });
}

describe("Android counter sessions", () => {
  it("counts from the hardware counter value seen at start", () => {
    const started = startAndroid();
    expect(started).toMatchObject({ phase: "counting", steps: 0, gap: false });
    expect(sample(started, T0 + 60_000, android(10_420))).toMatchObject({ steps: 420, gap: false });
  });

  it("marks the missing initial interval incomplete while using the first later reading as the baseline", () => {
    const started = startAndroid(null);
    expect(started).toMatchObject({ steps: 0, gap: true });
    const later = sample(started, T0 + 60_000, android(9_000));
    const counted = sample(later, T0 + 120_000, android(9_150));
    expect(counted).toMatchObject({ steps: 150, gap: true });
    expect(transitionOutingSteps(counted, { type: "stop", session: S, at: T0 + 180_000 })).toMatchObject({ phase: "stopped", steps: 150, gap: true });
  });

  it("keeps steps from before a reboot and counts the new boot from zero", () => {
    const before = sample(startAndroid(), T0 + 60_000, android(10_500));
    const after = sample(before, T0 + 120_000, android(80, 8));
    expect(after).toMatchObject({ steps: 580, gap: true });
    expect(sample(after, T0 + 180_000, android(100, 8))).toMatchObject({ steps: 600, gap: true });
  });
});

describe("iOS window sessions", () => {
  const started = transitionOutingSteps(OFF, { type: "start", planId: "p1", owner: "acct-a", session: S, at: T0, sample: ios(0) });

  it("uses the system total and never moves backwards", () => {
    const counted = sample(started, T0 + 60_000, ios(800));
    expect(counted).toMatchObject({ steps: 800 });
    expect(sample(counted, T0 + 90_000, ios(700))).toBe(counted);
  });
});

describe("local storage", () => {
  it("shows a stored session only to the account that started it", () => {
    const counted = sample(startAndroid(), T0 + 60_000, android(10_250));
    const raw = serializeOutingSteps(counted);
    expect(parseOutingSteps(raw, "acct-b")).toEqual(OFF);
    expect(parseOutingSteps(raw, null)).toEqual(OFF);
    const guest = transitionOutingSteps(OFF, { type: "start", planId: "p1", owner: null, session: S, at: T0, sample: ios(0) });
    expect(parseOutingSteps(serializeOutingSteps(guest), "acct-a")).toEqual(OFF);
    expect(parseOutingSteps(serializeOutingSteps(guest), null)).toEqual(guest);
  });
});
