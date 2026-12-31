import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { PlaceNameRow } from "@/lib/localPlaceName";
import { mapChipLabelFor, mapPlaceNameFor } from "@/lib/mapPlaceName";
import { placeNameCellId } from "@/lib/placeNameCells";

const HALF_VIEW = 0.008;

function named(center: [number, number], half = HALF_VIEW): string {
  const [lng, lat] = center;
  let rows: PlaceNameRow[] = [];
  try {
    rows = JSON.parse(readFileSync(`public/data/uk_place_names/${placeNameCellId(center)}.json`, "utf8"));
  } catch {
    // The sea has no file.
  }
  return mapPlaceNameFor({
    cityId: "london", center, arrival: null, rows,
    bounds: { west: lng - half, east: lng + half, south: lat - half, north: lat + half },
  }).name;
}

describe("the name of the settled view", () => {
  // Shared walks and shared locations outside London open on the London map.
  it.each([
    ["Bristol city centre", [-2.5973, 51.4539]],
    ["Glasgow", [-4.252, 55.861]],
    ["Shrewsbury", [-2.754, 52.7079]],
    ["Dublin", [-6.2638, 53.3459]],
    ["Belfast", [-5.9301, 54.5985]],
    ["Piccadilly & Soho", [-0.1335, 51.5136]],
    ["Clun", [-3.0299, 52.4213]],
  ] as [string, [number, number]][])("names %s from the London map", (name, center) => {
    expect(named(center)).toBe(name);
  });

  it("names no town over the sea, open country or the whole map", () => {
    expect(named([-4.9, 53.6])).toBe("UK and Ireland");
    expect(named([-3.95, 50.61])).toBe("UK and Ireland");
    expect(named([-2.754, 52.7079], 3)).toBe("UK and Ireland");
  });

  it("keeps a chosen name while the view is over it, and names the place behind Near me", () => {
    const at = { cityId: "london", center: [-0.1335, 51.5136], placeName: "Piccadilly & Soho" } as const;
    const label = (kind: string, text: string, chosenInView: boolean) => mapChipLabelFor({
      ...at, center: [...at.center], chosen: { cityId: "london", label: text, kind }, chosenInView,
    });
    expect(label("locality", "Soho", true)).toBe("Soho");
    expect(label("locality", "Soho", false)).toBe("Piccadilly & Soho");
    expect(label("near-me", "Near me", true)).toBe("Piccadilly & Soho");
  });
});
