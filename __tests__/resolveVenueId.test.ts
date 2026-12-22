import { describe, it, expect, vi } from "vitest";

import {
  buildVenueResolverIndex,
  resolveVenueId,
} from "@/scripts/whatson/resolveVenueId.mjs";
import { defined } from "@/__tests__/helpers/defined";
import { matchPubToVenue } from "@/lib/harvest/pubWebsiteAmenities";

function canonicalRow(overrides: Record<string, unknown> = {}) {
  return {
    pub_name: "The Test Arms",
    address: "1 Test Street, London, N16 0NY",
    latitude: 51.5,
    longitude: -0.1,
    ...overrides,
  };
}

describe("resolveVenueId", () => {
  it("resolves an exact grouping-key match", () => {
    const canonical = [canonicalRow()];
    const index = buildVenueResolverIndex(canonical);

    const resolved = resolveVenueId(
      { name: "The Test Arms", address: "1 Test Street, London, N16 0NY", lat: 51.5, lng: -0.1 },
      index,
    );

    expect(resolved).toEqual(expect.stringMatching(/^venue-/));
    expect(resolved).toBe([...index.exactByKey.values()][0]);
  });

  it("falls back to a postcode-district-confirmed name match when the exact key misses", () => {
    const canonical = [
      canonicalRow({
        pub_name: "The Rochester Castle",
        address: "145 Stoke Newington High Street, London, N16 0NY",
        latitude: 51.5619,
        longitude: -0.07542,
      }),
    ];
    const index = buildVenueResolverIndex(canonical);

    // Source row's own address string doesn't match the canonical formula
    // (different formatting), but shares a normalized name + postcode district.
    const resolved = resolveVenueId(
      { name: "The Rochester Castle - JD Wetherspoon", postcode: "N16 0AA" },
      index,
    );

    expect(resolved).toBe(index.exactByKey.values().next().value);
  });

  it("falls back to a coordinate-proximity-confirmed name match (<=75m) when no postcode is available", () => {
    const canonical = [
      canonicalRow({
        pub_name: "The Anchor",
        address: "12 River Street, London, SE1 1AA",
        latitude: 51.5045,
        longitude: -0.0865,
      }),
    ];
    const index = buildVenueResolverIndex(canonical);

    // ~50m away from the canonical coordinate, no postcode supplied.
    const resolved = resolveVenueId(
      { name: "The Anchor", lat: 51.50495, lng: -0.08585 },
      index,
    );

    const expectedId = defined([...index.byNormalizedName.get("anchor")!][0]).venueId;
    expect(resolved).toBe(expectedId);
  });

  it("returns null (never guesses) when multiple same-named candidates exist and more than one is confirmed", () => {
    const canonical = [
      canonicalRow({
        pub_name: "The Crown",
        address: "1 High Street, London, E1 1AA",
        latitude: 51.51,
        longitude: -0.07,
      }),
      canonicalRow({
        pub_name: "The Crown",
        address: "2 High Street, London, E1 1AB",
        latitude: 51.5101,
        longitude: -0.0701,
      }),
    ];
    const index = buildVenueResolverIndex(canonical);

    // Same postcode district ("E1") matches both candidates -> ambiguous.
    const resolved = resolveVenueId({ name: "The Crown", postcode: "E1 2CD" }, index);
    expect(resolved).toBeNull();
  });

  it("returns null (never guesses) when multiple same-named candidates exist and none is confirmed", () => {
    const canonical = [
      canonicalRow({
        pub_name: "The Crown",
        address: "1 High Street, London, E1 1AA",
        latitude: 51.51,
        longitude: -0.07,
      }),
      canonicalRow({
        pub_name: "The Crown",
        address: "99 Far Away Road, London, W9 9ZZ",
        latitude: 51.9,
        longitude: -0.9,
      }),
    ];
    const index = buildVenueResolverIndex(canonical);

    const resolved = resolveVenueId({ name: "The Crown", postcode: "SW1 1AA" }, index);
    expect(resolved).toBeNull();
  });

  it("returns null when there is no candidate at all", () => {
    const index = buildVenueResolverIndex([canonicalRow()]);
    const resolved = resolveVenueId({ name: "Nowhere Pub That Does Not Exist" }, index);
    expect(resolved).toBeNull();
  });

  it("returns null when the row has no usable name", () => {
    const index = buildVenueResolverIndex([canonicalRow()]);
    expect(resolveVenueId({ name: "" }, index)).toBeNull();
    expect(resolveVenueId(null as unknown as { name: string }, index)).toBeNull();
  });
});

// lib/reviewedSeparatePubs.json: one name, 71 m and one postcode district apart.
describe("two reviewed pubs of one name", () => {
  const GREEK_STREET = "venue-phqazo";
  const oldCompton = { name: "The Coach & Horses", lat: 51.513882, lng: -0.1296871 };
  const greekStreet = { name: "The Coach & Horses", lat: 51.5133, lng: -0.130129 };
  const candidate = { ...greekStreet, venueId: GREEK_STREET, address: "29 Greek St, London W1D 5DH", postcode: "W1D" };
  const index = { exactByKey: new Map<string, string>(), byNormalizedName: new Map([["coach and horses", [candidate]]]) };

  it("keeps an amenity, hours or what's-on read of one off the other", () => {
    const site = { website: "https://example.com/" };
    expect(matchPubToVenue({ ...oldCompton, ...site, osmId: "way/157771389" }, [candidate])).toBeNull();
    expect(matchPubToVenue({ ...greekStreet, ...site, osmId: "way/279533213" }, [candidate])?.venueId).toBe(GREEK_STREET);
  });

  it("keeps a listing of one off the other by its postcode, else by its point", () => {
    const { name } = oldCompton;
    expect(resolveVenueId({ name, postcode: "W1D 4TA" }, index)).toBeNull();
    expect(resolveVenueId({ name, address: "2 Old Compton Street, London W1D 4TA" }, index)).toBeNull();
    expect(resolveVenueId(oldCompton, index)).toBeNull();
    expect(resolveVenueId({ name, postcode: "W1D" }, index)).toBeNull();
    expect(resolveVenueId(greekStreet, index)).toBe(GREEK_STREET);
    expect(resolveVenueId({ name, postcode: "W1D 5DH" }, index)).toBe(GREEK_STREET);
  });
});

describe("the canonical index loader", () => {
  it("loads the real dataset for the shared resolver", async () => {
    const { loadCanonicalVenueIndex } = await import("@/scripts/whatson/loadCanonicalVenueIndex.mjs");
    const index = loadCanonicalVenueIndex();
    expect(resolveVenueId({ name: "Arnos Arms", lat: 51.6162, lng: -0.132117 }, index)).toBe("venue-xjf3n0");
  });

  it("fails closed when the canonical dataset cannot be read", async () => {
    vi.resetModules();
    vi.doMock("node:fs", () => ({ readFileSync: () => { throw new Error("dataset unavailable"); } }));
    try {
      const { loadCanonicalVenueIndex } = await import("@/scripts/whatson/loadCanonicalVenueIndex.mjs");
      expect(() => loadCanonicalVenueIndex()).toThrow("dataset unavailable");
    } finally {
      vi.doUnmock("node:fs");
      vi.resetModules();
    }
  });
});
