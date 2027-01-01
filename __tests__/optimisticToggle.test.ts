import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyOptimisticFlip,
  CHEERS_GATE_PROMPT,
  cheersTapFeedback,
  postReactionToggle,
  reconcileToggle,
  type ToggleBase,
} from "@/lib/optimisticToggle";

describe("cheersTapFeedback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("503 failure path: the optimistic state reverts and the claim-a-handle prompt shows", async () => {
    // The full failure path, exactly as the button runs it: optimistic flip →
    // POST answers 503 → outcome failed → feedback says revert + prompt.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Reactions aren't working right now. Try again." }, { status: 503 })),
    );
    const base: ToggleBase = { mine: false, count: 5 };
    const predicted = applyOptimisticFlip(base);
    expect(predicted).toEqual({ mine: true, count: 6 }); // instant tick shown

    const outcome = await postReactionToggle({ id: "d1", actor: "a1", reaction: "cheers" });
    const feedback = cheersTapFeedback(outcome.kind !== "failed");

    // The prompt is shown, in the app's claim-a-handle voice…
    expect(feedback.prompt).toBe(CHEERS_GATE_PROMPT);
    expect(CHEERS_GATE_PROMPT).toMatch(/sign in or choose a handle/i);
    // …and the button must drop its optimistic override: with pending cleared
    // the view snaps back to the authoritative pre-flip base — the revert.
    expect(feedback.revertOptimistic).toBe(true);
    expect(reconcileToggle(base, null).view).toEqual(base);
  });
});
