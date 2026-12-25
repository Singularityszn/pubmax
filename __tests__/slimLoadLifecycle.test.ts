import { describe, expect, it } from "vitest";
import {
  transitionSlimLoadLifecycle,
  type SlimLoadLifecycleState,
} from "@/lib/slimLoadLifecycle";

const activePhases = ["fetching", "landed", "retrying"] as const;

describe("slim load lifecycle", () => {
  describe.each(activePhases)("a %s load", (phase) => {
    const state = { phase, holds: [1, 2], shared: false } satisfies SlimLoadLifecycleState;

    it("keeps a held request during the unread check", () => {
      const result = transitionSlimLoadLifecycle(state, { type: "check-unread" });
      expect(result.state).toBe(state);
      expect(result.effects).toEqual([]);
    });
  });

  it("abandons a rejected or stale payload immediately when reopening without readers", () => {
    const state: SlimLoadLifecycleState = { phase: "landed", holds: [], shared: false };
    expect(transitionSlimLoadLifecycle(state, { type: "reopen" })).toEqual({
      state: { phase: "aborted" }, effects: ["drop-entry", "abort"],
    });
  });
});
