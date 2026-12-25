import { describe, expect, it } from "vitest";

import { palVoiceMinutesLeft } from "@/lib/palVoiceCall";

describe("the prepaid balance required by the operator's conservative allowance decision", () => {
  it.each([
    ["a prepaid call after six minutes of earlier calls", 9, 21],
    ["the monthly allowance is fully prepaid", 30, 0],
    ["a grant admitted at 29 minutes", 32, 0],
  ])("%s", (_label, usedMinutes, left) => {
    expect(palVoiceMinutesLeft(usedMinutes)).toBe(left);
  });
});
