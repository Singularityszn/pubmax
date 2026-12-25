import { describe, expect, it } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import {
  claimPromptBudget,
  hasPromptBudgetFor,
  promptBudgetHolder,
  releasePromptBudget,
} from "@/lib/promptBudget";

describe("promptBudget (one surface per session)", () => {
  it("starts free", () => {
    const s = memoryStorage();
    expect(promptBudgetHolder(s)).toBeNull();
    expect(hasPromptBudgetFor("a2hs", s)).toBe(true);
    expect(hasPromptBudgetFor("first-run-tour", s)).toBe(true);
  });

  it("first claim wins; a second surface is blocked", () => {
    const s = memoryStorage();
    expect(claimPromptBudget("first-run-tour", s)).toBe(true);
    expect(promptBudgetHolder(s)).toBe("first-run-tour");
    // A2HS can no longer show this session.
    expect(hasPromptBudgetFor("a2hs", s)).toBe(false);
    expect(claimPromptBudget("a2hs", s)).toBe(false);
    // Holder unchanged.
    expect(promptBudgetHolder(s)).toBe("first-run-tour");
  });

  it("claim is idempotent for the holder", () => {
    const s = memoryStorage();
    expect(claimPromptBudget("a2hs", s)).toBe(true);
    expect(claimPromptBudget("a2hs", s)).toBe(true);
    expect(hasPromptBudgetFor("a2hs", s)).toBe(true);
  });

  it("only the holder can release; then another surface may claim", () => {
    const s = memoryStorage();
    claimPromptBudget("a2hs", s);
    // A non-holder release is a no-op.
    releasePromptBudget("first-run-tour", s);
    expect(promptBudgetHolder(s)).toBe("a2hs");
    // The holder releases the wasted moment.
    releasePromptBudget("a2hs", s);
    expect(promptBudgetHolder(s)).toBeNull();
    expect(claimPromptBudget("identity-nudge", s)).toBe(true);
    expect(promptBudgetHolder(s)).toBe("identity-nudge");
  });

  it("empty surface never claims", () => {
    const s = memoryStorage();
    expect(claimPromptBudget("", s)).toBe(false);
    expect(promptBudgetHolder(s)).toBeNull();
  });

  it("allows the first eligible prompt without an analytics question", () => {
    const session = memoryStorage();
    expect(claimPromptBudget("first-run-tour", session)).toBe(true);
    expect(claimPromptBudget("a2hs", session)).toBe(false);
  });
});
