import { describe, it, expect } from "vitest";

import {
  lastTrainBadge,
  lastTrainComposeFields,
  type LastTrainBadge,
} from "@/lib/lastTrainBadge";

// Pure badge logic for IDEAS A5 / PRD story 36. No network, no clock — every
// input is passed in. The honesty invariant under test: we ONLY claim what the
// timestamps prove ("before"/"after the last train"), NEVER "made the last
// train", and we return null whenever we can't back a claim with live data.

// A leave-by clock to anchor the relative-time cases around.
const LEAVE_BY = "2026-07-07T23:30:00.000Z";

describe("lastTrainBadge — honest happy path", () => {
  it("stamps 'before the last train' (safe) when posted before leave-by", () => {
    const badge = lastTrainBadge("2026-07-07T23:00:00.000Z", LEAVE_BY, "order_one_more");
    expect(badge).toEqual<LastTrainBadge>({ label: "before the last train", tone: "safe" });
  });

  it("stamps 'after the last train' (risk) when posted after leave-by", () => {
    const badge = lastTrainBadge("2026-07-07T23:45:00.000Z", LEAVE_BY, "train_risk");
    expect(badge).toEqual<LastTrainBadge>({ label: "after the last train", tone: "risk" });
  });
});

describe("lastTrainBadge — refuses to guess (null cases)", () => {
  it("returns null when TfL was unreachable (live_data_unavailable)", () => {
    expect(
      lastTrainBadge("2026-07-07T23:00:00.000Z", LEAVE_BY, "live_data_unavailable"),
    ).toBeNull();
  });
});

describe("lastTrainComposeFields — Spill create payload (Wave G1)", () => {
  it("stores the station's final leave-by time, not that of a line that ends earlier", () => {
    const decision = { decision: "settle_up_now" as const, leaveByIso: "2026-07-07T22:49:00.000Z", finalLeaveByIso: LEAVE_BY };
    const fields = lastTrainComposeFields(decision);
    expect(fields?.leaveByIso).toBe(LEAVE_BY);
    // Posted between the two: other trains still run.
    expect(lastTrainBadge("2026-07-07T23:00:00.000Z", fields?.leaveByIso, fields?.lastTrainDecision)?.label).toBe("before the last train");
  });

  it("omits fields when finalLeaveByIso is missing or unparseable", () => {
    expect(
      lastTrainComposeFields({ decision: "order_one_more", finalLeaveByIso: null }),
    ).toBeNull();
    expect(
      lastTrainComposeFields({ decision: "order_one_more", finalLeaveByIso: "" }),
    ).toBeNull();
    expect(
      lastTrainComposeFields({ decision: "train_risk", finalLeaveByIso: "not-a-date" }),
    ).toBeNull();
  });
});

describe("lastTrainBadge — timezone safety (instants, not wall clocks)", () => {
  it("a leave-by expressed in a non-UTC offset still ranks correctly", () => {
    // leaveBy 23:30Z, expressed as 22:30-01:00 == same instant. Posted 23:45Z is
    // after it → risk. Confirms both sides are normalised to epoch millis.
    const badge = lastTrainBadge(
      "2026-07-07T23:45:00.000Z",
      "2026-07-07T22:30:00.000-01:00",
      "settle_up_now",
    );
    expect(badge).toEqual<LastTrainBadge>({ label: "after the last train", tone: "risk" });
  });
});
