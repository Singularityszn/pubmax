import { describe, expect, it, vi } from "vitest";

import {
  dispatchCheapPintPings,
  type CheapPintPingDispatchDeps,
} from "@/lib/cheapPintPingDispatch.server";
import type { StepOutNudgePref } from "@/lib/stepOutNudgeStore";

vi.mock("@/lib/cheapPintPingSelect.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cheapPintPingSelect.server")>();
  return {
    ...actual,
    selectCheapPintPing: vi.fn(actual.selectCheapPintPing),
  };
});

const ACTOR = "profile:44444444-4444-4444-8444-444444444444";
const TOKEN = "webpush:cheap-pint-token";
const WED_5PM = new Date("2026-08-19T16:00:00.000Z");

function pref(partial: Partial<StepOutNudgePref> = {}): StepOutNudgePref {
  return {
    ownerActor: ACTOR,
    enabled: false,
    subscriptionToken: TOKEN,
    lastSentAt: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    cheapPintQualified: true,
    cheapPintEnabled: true,
    cheapPintDeclined: false,
    cheapPintSentAt: null,
    ...partial,
  };
}

describe("dispatchCheapPintPings", () => {
  it("skips when no grounded pint is available", async () => {
    const send = vi.fn();
    const deps: CheapPintPingDispatchDeps = {
      listSendReady: async (after) => after ? [] : [pref()],
      resolveAccountId: async () => "user-1",
      selectPayload: async () => null,
      send,
      claim: vi.fn(async () => true),
      release: vi.fn(),
    };
    const summary = await dispatchCheapPintPings(WED_5PM, deps);
    expect(summary.skippedNoGroundedPint).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("claims cheap_pint_sent_at, then sends once", async () => {
    const claim = vi.fn(async () => true);
    const release = vi.fn();
    const deps: CheapPintPingDispatchDeps = {
      listSendReady: async (after) => after ? [] : [pref()],
      resolveAccountId: async () => "user-1",
      selectPayload: async () => ({
        title: "Cheap pint nearby",
        body: "£4.50 at Example — about 5 min walk nearby.",
        url: "/map?sel=venue-1",
        venueId: "venue-1",
        priceLabel: "£4.50",
      }),
      send: async () => ({ sent: 1, pruned: 0, errors: 0 }),
      claim,
      release,
    };
    const summary = await dispatchCheapPintPings(WED_5PM, deps);
    expect(summary.sent).toBe(1);
    expect(claim).toHaveBeenCalledWith(ACTOR, WED_5PM.toISOString());
    expect(release).not.toHaveBeenCalled();
  });
});
