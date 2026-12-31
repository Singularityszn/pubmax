import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { rememberedAreaNamesView } from "@/lib/areaButton";
import { localPlaceName, type PlaceNameRow } from "@/lib/localPlaceName";
import { arrivalCardTitle } from "@/lib/mapDisplayName";
import { mapChipLabelFor, mapPlaceNameFor } from "@/lib/mapPlaceName";
import { placeNameCellId } from "@/lib/placeNameCells";

const HALF_VIEW = 0.008;

function named(center: [number, number], half = HALF_VIEW, read = true): string {
  const [lng, lat] = center;
  let rows: PlaceNameRow[] = [];
  try {
    rows = JSON.parse(readFileSync(`public/data/uk_place_names/${placeNameCellId(center)}.json`, "utf8"));
  } catch {
    // The sea has no file.
  }
  return mapPlaceNameFor({
    cityId: "london", center, arrival: null,
    nameAt: read ? (at, viewKm, options) => localPlaceName(rows, at, viewKm, options) : null,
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

  it("names a city only where that city is when the names cannot be read", () => {
    const unread = (center: [number, number]) => named(center, HALF_VIEW, false);
    expect(unread([-0.396, 51.655])).toBe("UK and Ireland"); // Watford
    expect(unread([-2.29, 53.483])).toBe("UK and Ireland"); // Salford
    expect(unread([-0.168, 51.403])).toBe("London"); // Mitcham
    expect(unread([-1.2577, 51.752])).toBe("Oxford");
  });

  it("names the first-visit card for a shared location or an address that names a place", () => {
    const title = (name: string, readerHere: boolean, addressNamesPlace: boolean) =>
      arrivalCardTitle(name, { readerHere, addressNamesPlace });
    expect(title("Bristol", false, true)).toBe("Bristol");
    expect(title("Shrewsbury", true, false)).toBe("Shrewsbury");
    expect(title("London", false, false)).toBe("Where to?");
    expect(title("UK and Ireland", true, false)).toBe("Near you");
    expect(title("UK and Ireland", false, true)).toBe("Where to?");
  });

  it("drops Near me once no location is shared", () => {
    const bounds = { west: -0.2, east: 0, south: 51.45, north: 51.55 };
    const nearMe = (viewer: { lat: number; lng: number } | null, settled: typeof bounds | null = bounds) =>
      rememberedAreaNamesView({ kind: "near-me" }, settled, [-0.1, 51.5], viewer);
    expect(nearMe({ lat: 51.5, lng: -0.1 })).toBe(true);
    expect(nearMe({ lat: 52.7, lng: -2.75 })).toBe(false);
    expect(nearMe(null)).toBe(false);
    expect(nearMe(null, null)).toBe(false);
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
