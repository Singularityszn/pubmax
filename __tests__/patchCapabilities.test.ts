import { describe, expect, it } from "vitest";

import type { CapabilityAvailability } from "@/lib/cityCapabilities";
import { NIGHT_PATCHES } from "@/lib/nightPatches";
import {
  countPatchEvidence,
  derivePatchCapabilities,
  derivePatchProfile,
  derivePatchProfileFromCounts,
  PATCH_EVIDENCE_FLOORS,
  patchIsLimited,
  summarisePatchEvidence,
  type PatchCapabilityKey,
  type PatchEvidenceCounts,
  type PatchPricedInput,
} from "@/lib/patchCapabilities";

const SOHO = NIGHT_PATCHES[0]; // 51.5136, -0.1365
const ASOF = "2026-07-03";

/** N priced venues sitting exactly on a patch centre (distance 0, always in). */
function pricedAt(
  patch: { lat: number; lng: number },
  n: number,
  extra: Partial<PatchPricedInput> = {},
): PatchPricedInput[] {
  return Array.from({ length: n }, () => ({
    lat: patch.lat,
    lng: patch.lng,
    cheapestPrice: 5.5,
    ...extra,
  }));
}

function counts(over: Partial<PatchEvidenceCounts> = {}): PatchEvidenceCounts {
  return { pricedVenues: 0, whatsOnRows: 0, foodVenues: 0, transportAnchors: 0, ...over };
}

describe("countPatchEvidence — hermetic counts from fixture data", () => {
  it("counts only priced venues inside the footprint", () => {
    const near = pricedAt(SOHO, 3);
    const far: PatchPricedInput = { lat: 55.9, lng: -3.19, cheapestPrice: 4 }; // Edinburgh
    const unpriced: PatchPricedInput = { lat: SOHO.lat, lng: SOHO.lng, cheapestPrice: null };
    const out = countPatchEvidence(SOHO, { venues: [...near, far, unpriced] });
    expect(out.pricedVenues).toBe(3);
  });

  it("excludes non-pub anchors from all pint evidence counts", () => {
    const out = countPatchEvidence(SOHO, {
      venues: [
        ...pricedAt(SOHO, 1),
        ...pricedAt(SOHO, 1, {
          kind: "pub",
          filterHints: { amenities: { food: true } },
          zone: 1,
        }),
        ...pricedAt(SOHO, 1, {
          kind: "bar",
          filterHints: { amenities: { food: true } },
          zone: 1,
        }),
        ...pricedAt(SOHO, 1, {
          kind: "food",
          filterHints: { amenities: { food: true } },
          zone: 1,
        }),
      ],
    });

    expect(out).toEqual({
      pricedVenues: 2,
      whatsOnRows: 0,
      foodVenues: 1,
      transportAnchors: 1,
    });
  });
});

describe("FENCE — no capability renders available without meeting its evidence floor", () => {
  it("holds across a wide count sweep for every patch and capability", () => {
    const keys: PatchCapabilityKey[] = ["prices", "whatsOn", "food", "transport"];
    const countField: Record<PatchCapabilityKey, keyof PatchEvidenceCounts> = {
      prices: "pricedVenues",
      whatsOn: "whatsOnRows",
      food: "foodVenues",
      transport: "transportAnchors",
    };
    for (let c = 0; c <= 40; c += 1) {
      for (const key of keys) {
        const profile = derivePatchProfileFromCounts(
          "p",
          "P",
          counts({ [countField[key]]: c } as Partial<PatchEvidenceCounts>),
        );
        const availability: CapabilityAvailability = profile[key].availability;
        if (availability === "available") {
          expect(c).toBeGreaterThanOrEqual(PATCH_EVIDENCE_FLOORS[key].available);
        }
      }
    }
  });

  it("derived-from-data profiles never claim available under the floor", () => {
    // 9 priced pubs (one below the prices floor of 10): must read limited, never
    // available, and the patch must be flagged limited.
    const profile = derivePatchProfile(SOHO, { venues: pricedAt(SOHO, 9) }, { asOf: ASOF });
    expect(profile.prices.availability).toBe("limited");
    expect(patchIsLimited(profile)).toBe(true);
  });
});

describe("derivePatchCapabilities — the whole coverage map", () => {
  it("does NOT paint uniform coverage — patches differ by real data", () => {
    const map = derivePatchCapabilities({
      venues: [...pricedAt(NIGHT_PATCHES[0], 12), ...pricedAt(NIGHT_PATCHES[1], 3)],
    });
    expect(map[NIGHT_PATCHES[0].id].releaseTier).toBe("core");
    expect(map[NIGHT_PATCHES[1].id].releaseTier).toBe("preview");
    expect(map[NIGHT_PATCHES[2].id].prices.availability).toBe("unavailable");
  });
});

describe("summarisePatchEvidence — honest, plain, no em dashes", () => {
  it("adds a listings/food clause only when asked and measured", () => {
    const profile = derivePatchProfileFromCounts(
      "soho",
      "Soho",
      counts({ pricedVenues: 12, whatsOnRows: 2, foodVenues: 9 }),
    );
    expect(summarisePatchEvidence(profile, { includeListings: true })).toBe(
      "12 priced pubs around Soho, thin on listings.",
    );
    expect(summarisePatchEvidence(profile, { includeFood: true })).toBe(
      "12 priced pubs around Soho, 9 with food.",
    );
  });
});
