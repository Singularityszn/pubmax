import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";

const boundaries = JSON.parse(readFileSync(path.join(process.cwd(), "data/london_boroughs_simplified.json"), "utf8")) as BoroughBoundaryCollection;

describe("London borough classifier", () => {
  it("classifies a known point using polygon containment", () => {
    expect(boroughNameForPoint(51.5079, -0.0877, boundaries)).toBe("Southwark");
  });

  it("does not snap an outside point to the nearest borough", () => {
    expect(boroughNameForPoint(52.4862, -1.8904, boundaries)).toBeNull();
  });
});
