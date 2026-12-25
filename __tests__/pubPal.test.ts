import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPalDraft, DEFAULT_PAL_DRAFT, hasPalRouteActivation, markPalRouteActivation, PAL_ROUTE_ACTIVATION_KEY, palMasteryProgress, palOnboardingDraftKey, readPalOnboardingDraft, writePalOnboardingDraft } from "@/lib/pubPal";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return { get length() { return values.size; }, clear: () => values.clear(), getItem: (key) => values.get(key) ?? null, key: (index) => [...values.keys()][index] ?? null, removeItem: (key) => { values.delete(key); }, setItem: (key, value) => { values.set(key, value); } };
}

afterEach(() => { delete (globalThis as { window?: unknown }).window; });

describe("Pub Pal domain", () => {

  it("rejects arbitrary species and voice identifiers", () => {
    expect(cleanPalDraft({ ...DEFAULT_PAL_DRAFT, name: "Morrow", appearance: { ...DEFAULT_PAL_DRAFT.appearance, species: "dragon" } })).toBeNull();
    expect(cleanPalDraft({ ...DEFAULT_PAL_DRAFT, name: "Morrow", voice: { ...DEFAULT_PAL_DRAFT.voice, id: "cloned-person" } })).toBeNull();
  });

  it("round-trips an incomplete five-step onboarding draft safely", () => {
    const storage = memoryStorage();
    const setItem = vi.spyOn(storage, "setItem");
    (globalThis as { window?: { localStorage: Storage } }).window = { localStorage: storage };
    writePalOnboardingDraft("user-1", {
      step: 2,
      draft: { ...DEFAULT_PAL_DRAFT, name: "Nova" },
      privacy: { proposeMemories: false, visible: true, muted: false },
    });
    expect(window.localStorage.getItem(palOnboardingDraftKey("user-1"))).toContain('"version":1');
    expect(readPalOnboardingDraft("user-1")).toMatchObject({ step: 2, draft: { name: "Nova" } });
    expect(readPalOnboardingDraft("user-2")).toBeNull();
    writePalOnboardingDraft("user-1", {
      step: 2,
      draft: { ...DEFAULT_PAL_DRAFT, name: "Nova" },
      privacy: { proposeMemories: false, visible: true, muted: false },
    });
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it("records route-first Pal eligibility without route or location context", () => {
    (globalThis as { window?: { localStorage: Storage; dispatchEvent: (event: Event) => boolean } }).window = { localStorage: memoryStorage(), dispatchEvent: () => true };
    expect(hasPalRouteActivation()).toBe(false);
    markPalRouteActivation();
    expect(hasPalRouteActivation()).toBe(true);
    const stored = window.localStorage.getItem(PAL_ROUTE_ACTIVATION_KEY) ?? "";
    expect(stored).toContain('"version":1');
    expect(stored).not.toMatch(/lat|lng|venue|planId|route/i);
  });
});

describe("palMasteryProgress", () => {
  it("measures the gap from the last item earned, not from zero", () => {
    const early = palMasteryProgress(0);
    expect(early.next?.id).toBe("signal-ring");
    expect(early.pointsToNext).toBe(40);
    expect(early.fraction).toBe(0);

    const midway = palMasteryProgress(65);
    expect(midway.next?.id).toBe("gin-glass");
    expect(midway.pointsToNext).toBe(25);
    expect(midway.fraction).toBeCloseTo(0.5, 5);
  });
});
