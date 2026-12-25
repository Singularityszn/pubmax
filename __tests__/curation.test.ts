import { describe, it, expect } from "vitest";
import { getVenueCuration, normaliseVenueName } from "@/lib/curation";
import { makeRow } from "./helpers/venueFixtures";

describe("getVenueCuration", () => {
  it("marks a known writer pick as sourced", () => {
    const curation = getVenueCuration([makeRow({ pub_name: "The Grapes" })]);
    expect(curation.writerPick).toBe(true);
    expect(curation.provenance).toBe("sourced");
  });

  it("does NOT over-label weak signals (traditional/historic/cool)", () => {
    for (const word of ["traditional", "historic", "cool"]) {
      const curation = getVenueCuration([
        makeRow({ pub_name: "The Nothing", description: `A ${word} old boozer.` }),
      ]);
      expect(curation.heritageNote).toBeUndefined();
      expect(curation.provenance).toBeUndefined();
    }
  });

  it("infers heritage from a strong signal as an unverified anecdote", () => {
    const curation = getVenueCuration([
      makeRow({ pub_name: "The Nothing", description: "A grand Victorian corner pub." }),
    ]);
    expect(curation.heritageNote).toBeDefined();
    expect(curation.heritageEra).toContain("unverified");
    expect(curation.provenance).toBe("anecdote");
  });

  it("flags nearWater from address keywords", () => {
    expect(getVenueCuration([makeRow({ address: "Wapping Wall" })]).nearWater).toBe(true);
    expect(getVenueCuration([makeRow({ address: "A riverside spot" })]).nearWater).toBe(true);
    expect(getVenueCuration([makeRow({ address: "Dry Inland Road" })]).nearWater).toBeFalsy();
  });

  it("keeps description hints when a venue has other price rows", () => {
    const plain = makeRow({ price_gbp: 6 });
    const described = makeRow({
      price_gbp: 7,
      description: "A Victorian pub beside the Thames.",
    });
    for (const prices of [[plain, described], [described, plain]]) {
      expect(getVenueCuration(prices)).toMatchObject({
        nearWater: true,
        heritageEra: "Historic (unverified)",
        provenance: "anecdote",
      });
    }
  });

  it("address-qualifies Eating Europe's Islington Albion without labelling other Albions", () => {
    const barnsbury = getVenueCuration([
      makeRow({ pub_name: "The Albion", address: "Barnsbury, N1 1HW" }),
    ]);
    expect(barnsbury.heritageNote).toBeDefined();
    expect(barnsbury.sourceLabel).toBe("Eating Europe");
    expect(barnsbury.provenance).toBe("sourced");

    const other = getVenueCuration([
      makeRow({ pub_name: "The Albion", address: "121 Hammersmith Rd, London W14" }),
    ]);
    expect(other.heritageNote).toBeUndefined();
    expect(other.sourceLabel).toBeUndefined();
  });
});

describe("normaliseVenueName", () => {
  it("lowercases and collapses whitespace", () => {
    expect(normaliseVenueName("  The   Grapes  ")).toBe("the grapes");
  });
});
