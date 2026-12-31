// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import MapArrivalCard from "@/components/map/MapArrivalCard";
import { useMapPlaceName } from "@/components/map/pubmap/useMapPlaceName";
import { rememberedAreaNamesView } from "@/lib/areaButton";
import { localPlaceName, type PlaceNameRow } from "@/lib/localPlaceName";
import { arrivalCardTitle } from "@/lib/mapDisplayName";
import type { MapChosenArea } from "@/lib/mapChosenArea";
import { mapChipLabelFor, mapPlaceNameFor } from "@/lib/mapPlaceName";
import { placeNameCellId } from "@/lib/placeNameCells";

const route = vi.hoisted((): { city?: string } => ({}));
vi.mock("next/navigation", () => ({ useParams: () => route }));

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

  it("names the first-visit card only for a place the reader stands in, chose or opened", () => {
    const title = (name: string, readerHere: boolean, placeNamed: boolean) =>
      arrivalCardTitle(name, { readerHere, placeNamed });
    expect(title("Shrewsbury", true, false)).toBe("Shrewsbury");
    expect(title("UK and Ireland", true, false)).toBe("Near you");
    expect(title("UK and Ireland", false, true)).toBe("Where to?");

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const willesden = { cityId: "london", kind: "locality", label: "Willesden", slug: "willesden", center: [-0.2296, 51.5468] } as const;
    const view = ([lng, lat]: readonly [number, number]) => ({
      center: [lng, lat] as [number, number],
      bounds: { west: lng - 0.02, east: lng + 0.02, south: lat - 0.02, north: lat + 0.02 },
    });
    const london = view([-0.1276, 51.5072]);
    function Card({ at, chosen }: { at: typeof london; chosen: MapChosenArea | null }) {
      const { mapPlaceName, placeChosen, readerInView } = useMapPlaceName({
        cityId: "london", ...at, arrival: null, unsettledName: "London", chosen, viewer: null, reader: null, away: false,
      });
      return createElement(MapArrivalCard, {
        placeName: mapPlaceName, placeChosen, readerHere: readerInView, onUseLocation: () => {}, onChooseArea: () => {},
      });
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const card = (at: typeof london, chosen: MapChosenArea | null = null) => {
      act(() => root.render(createElement(Card, { at, chosen })));
      return host.querySelector("h2")?.textContent;
    };
    try {
      expect(card(london)).toBe("Where to?"); // `/map` and `/map/arrival`
      expect(card(london, { ...willesden, center: [...willesden.center] })).toBe("Where to?"); // still flying
      expect(card(view(willesden.center), { ...willesden, center: [...willesden.center] })).toBe("Willesden");
      route.city = "london";
      expect(card(london)).not.toBe("Where to?");
    } finally {
      delete route.city;
      act(() => root.unmount());
      host.remove();
    }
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
