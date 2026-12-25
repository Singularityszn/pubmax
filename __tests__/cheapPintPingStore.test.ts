import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetStepOutNudgeStore,
  memoryStepOutNudgeStore,
} from "@/lib/stepOutNudgeStore";
import { canPromptCheapPint } from "@/lib/cheapPintPing";

const ACTOR = "profile:22222222-2222-4222-8222-222222222222";

describe("cheap pint ping store", () => {
  beforeEach(() => {
    __resetStepOutNudgeStore();
  });

  it("qualifies once and prompts until opt-in or decline", async () => {
    const qualified = await memoryStepOutNudgeStore.qualifyCheapPint(ACTOR);
    expect(qualified.cheapPintQualified).toBe(true);
    expect(canPromptCheapPint({
      qualified: qualified.cheapPintQualified,
      enabled: qualified.cheapPintEnabled,
      declined: qualified.cheapPintDeclined,
      sentAt: qualified.cheapPintSentAt,
    })).toBe(true);

    const again = await memoryStepOutNudgeStore.qualifyCheapPint(ACTOR);
    expect(again.cheapPintQualified).toBe(true);
  });
});
