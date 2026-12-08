import { describe, expect, it } from "vitest";
import { hapticEngineFor, shouldPlayHaptic } from "@/lib/nativeHaptics";

describe("roulette landing haptic", () => {
  it("uses a light impact and respects reduced motion", () => {
    expect(hapticEngineFor("pick-landed")).toEqual({ kind: "impact", style: "Light" });
    expect(shouldPlayHaptic({ isNative: true, reducedMotion: true })).toBe(false);
  });
});
