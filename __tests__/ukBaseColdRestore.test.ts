import { describe, expect, it } from "vitest";

import {
  parseUkBaseRestoreResponse,
} from "@/components/map/pubmap/useUkBaseStreaming";
import type { UkBasePub } from "@/lib/ukBasePubs";

const PUB: UkBasePub = {
  id: "venue-uk-n1",
  name: "The Anchor",
  address: "1 Dock Road",
  lat: 51.42,
  lng: -0.18,
  curatedVenueId: "",
  kind: "pub",
};

describe("parseUkBaseRestoreResponse", () => {
  it("preserves valid estimate metadata on direct and former-id restoration", () => {
    const pub = { ...PUB, estimate: { priceGbp: 5.5, basis: "nearby", sampleSize: 3, detail: 2, computedAt: "2026-11-13" } };
    expect(parseUkBaseRestoreResponse({ pub }, PUB.id)).toEqual(pub);
    expect(parseUkBaseRestoreResponse({ pub, formerId: "venue-uk-w9" }, "venue-uk-w9")).toEqual(pub);
    for (const invalid of [{ priceGbp: 99 }, { sampleSize: 2 }, { detail: 5 }, { computedAt: "invalid" }]) {
      expect(parseUkBaseRestoreResponse({ pub: { ...pub, estimate: { ...pub.estimate, ...invalid } } }, PUB.id)).toEqual(PUB);
    }
  });

  it("rejects a mismatched id, curated id, or shapeless body", () => {
    expect(parseUkBaseRestoreResponse({ pub: PUB }, "venue-uk-n2")).toBeNull();
    expect(
      parseUkBaseRestoreResponse(
        { pub: { ...PUB, id: "venue-7l4pei" } },
        "venue-7l4pei",
      ),
    ).toBeNull();
    expect(parseUkBaseRestoreResponse(null, "venue-uk-n1")).toBeNull();
    expect(parseUkBaseRestoreResponse({ pub: { id: "venue-uk-n1" } }, "venue-uk-n1")).toBeNull();
  });
});
