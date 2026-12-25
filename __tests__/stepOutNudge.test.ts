import { describe, expect, it } from "vitest";

import {
  canSendStepOutNudge,
  STEP_OUT_NUDGE_WEEK_MS,
} from "@/lib/stepOutNudge";

describe("stepOutNudge frequency cap", () => {
  it("allows a first send and blocks inside the week window", () => {
    const now = Date.parse("2026-08-08T12:00:00.000Z");
    expect(canSendStepOutNudge(null, now)).toBe(true);
    expect(canSendStepOutNudge("2026-08-08T10:00:00.000Z", now)).toBe(false);
    expect(
      canSendStepOutNudge(
        new Date(now - STEP_OUT_NUDGE_WEEK_MS).toISOString(),
        now,
      ),
    ).toBe(true);
  });
});
