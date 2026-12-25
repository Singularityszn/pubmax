import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// @ts-expect-error The dependency-free validator is shared with the Node data gate.
// prettier-ignore
import { EXPECTED_NIGHT_AREA_SLUGS, validateLateFoodEvidence } from "@/scripts/lib/validateLateFoodEvidence.mjs";

const fixture = JSON.parse(
  readFileSync(
    path.join(process.cwd(), "public/data/late_food_evidence.json"),
    "utf8",
  ),
);

const LOCALITY_NAMES: string[] = JSON.parse(
  readFileSync(
    path.join(process.cwd(), "public/data/london_localities.json"),
    "utf8",
  ),
).localities.map((locality: { name: string }) => locality.name);

const validate = (snapshot: unknown): string[] =>
  validateLateFoodEvidence(snapshot, LOCALITY_NAMES);

describe("late-food evidence snapshot", () => {
  it("covers all 20 canonical Night Areas and passes provenance validation", () => {
    expect(Object.keys(fixture.areas).sort()).toEqual(
      [...EXPECTED_NIGHT_AREA_SLUGS].sort(),
    );
    expect(EXPECTED_NIGHT_AREA_SLUGS).toHaveLength(20);
    expect(validate(fixture)).toEqual([]);
  });

  it("rejects an option whose published anchor loses provenance", () => {
    const invalid = structuredClone(fixture);
    delete invalid.areas["piccadilly-soho"].options[0].anchor.sourceUrl;
    expect(validate(invalid).join(" ")).toMatch(
      /sourced anchor/i,
    );
  });

  it("rejects an anchor document published for a different branch", () => {
    const invalid = structuredClone(fixture);
    invalid.areas.richmond.options[0].anchor.sourceUrl =
      "https://www.francomanca.co.uk/wp-content/uploads/2026/02/FM-MENU-L0226NC-WATERLOO-V2.pdf";
    expect(validate(invalid).join(" ")).toMatch(/names waterloo/i);
  });

  it("rejects competitor or review-aggregator provenance", () => {
    const invalid = structuredClone(fixture);
    invalid.areas["piccadilly-soho"].options[0].source.sourceUrl =
      "https://www.tripadvisor.co.uk/example";
    expect(validate(invalid).join(" ")).toMatch(
      /official-operator provenance/i,
    );
  });
});
