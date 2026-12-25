
import { describe, expect, it } from "vitest";

import {
  categoryIsTrusted,
  firstQualifyingCluster,
  trustEventFingerprint,
  type TrustObservation,
} from "@/lib/priceTrustEvents";

const NOW = Date.parse("2026-08-16T18:00:00.000Z");

function observation(
  overrides: Partial<TrustObservation> & Pick<TrustObservation, "id" | "actor">,
): TrustObservation {
  return {
    venueId: "venue-one",
    drinkCategory: "beer",
    priceGbp: 4.2,
    submittedAt: NOW - 3_600_000,
    hidden: false,
    ...overrides,
  };
}

describe("firstQualifyingCluster", () => {
  it("credits every independent voice in the first threshold cluster", () => {
    const rows = [
      observation({ id: "obs-a", actor: "profile:aaa", submittedAt: NOW - 3_000 }),
      observation({ id: "obs-b", actor: "profile:bbb", submittedAt: NOW - 2_000 }),
      observation({ id: "obs-c", actor: "profile:ccc", submittedAt: NOW - 1_000 }),
    ];
    const cluster = firstQualifyingCluster(rows);
    expect(cluster).toEqual({
      observationIds: ["obs-a", "obs-b"],
      actors: ["profile:aaa", "profile:bbb"],
    });
  });

  it("does not form a cluster from one independent voice", () => {
    expect(
      firstQualifyingCluster(
        [observation({ id: "obs-a", actor: "profile:aaa" })],
      ),
    ).toBeNull();
  });

  it("does not let one actor count twice", () => {
    const rows = [
      observation({ id: "obs-a1", actor: "profile:aaa", submittedAt: NOW - 4_000 }),
      observation({ id: "obs-a2", actor: "profile:aaa", submittedAt: NOW - 2_000 }),
    ];
    expect(firstQualifyingCluster(rows)).toBeNull();
  });

  it("drops a hidden observation from the cluster", () => {
    const rows = [
      observation({ id: "obs-a", actor: "profile:aaa", submittedAt: NOW - 3_000 }),
      observation({
        id: "obs-b",
        actor: "profile:bbb",
        submittedAt: NOW - 2_000,
        hidden: true,
      }),
    ];
    expect(firstQualifyingCluster(rows)).toBeNull();
    expect(categoryIsTrusted(rows)).toBe(false);
  });

  it("refuses a pair that does not agree", () => {
    const rows = [
      observation({ id: "obs-a", actor: "profile:aaa", priceGbp: 4.2 }),
      observation({ id: "obs-b", actor: "profile:bbb", priceGbp: 9 }),
    ];
    expect(firstQualifyingCluster(rows)).toBeNull();
  });
});

describe("trustEventFingerprint", () => {
  it("changes when the cluster, venue, or category changes", () => {
    const base = trustEventFingerprint("venue-one", "beer", ["obs-a", "obs-b"]);
    expect(trustEventFingerprint("venue-two", "beer", ["obs-a", "obs-b"])).not.toBe(
      base,
    );
    expect(trustEventFingerprint("venue-one", "wine", ["obs-a", "obs-b"])).not.toBe(
      base,
    );
    expect(trustEventFingerprint("venue-one", "beer", ["obs-a", "obs-c"])).not.toBe(
      base,
    );
  });
});
