import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { type CityId } from "@/lib/cities";
import { CITY_BOUNDS } from "@/lib/cityBounds.mjs";
import { getCityCapabilityProfile } from "@/lib/cityCapabilities";
import {
  getNightAreasForCity,
  isNightAreaRouteReady,
} from "@/lib/nightAreas";
import { placesAreasForCity, placesPricesPill, placesCityRows } from "@/lib/places";
import derivedAreaData from "@/public/data/night_areas/uk_cities.json";
import {
  DERIVED_AREA_CITIES,
  deriveCityAreas,
} from "../scripts/build_city_night_areas.mjs";
import { isBasePubRow } from "../scripts/build_city_night_areas.mjs";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = path.resolve(__dirname, "..");

type BasePub = { osmId: string; name: string; lat: number; lng: number };
type PlaceNode = { cityId: string; name: string; kind: string; lat: number; lng: number };

function loadBasePubs(): BasePub[] {
  const manifest = JSON.parse(
    readFileSync(path.join(ROOT, "public/data/uk_base/manifest.json"), "utf8"),
  ) as { urlPrefix: string };
  const packDir = path.join(
    ROOT,
    "public/data/uk_base/packs",
    path.basename(manifest.urlPrefix.replace(/\/+$/, "")),
  );
  const pubs: BasePub[] = [];
  for (const file of readdirSync(packDir).filter((name) => name.endsWith(".json"))) {
    const shard = JSON.parse(readFileSync(path.join(packDir, file), "utf8")) as {
      pubs?: Array<[string, string, string, number, number, string]>;
    };
    for (const row of shard.pubs ?? []) {
      if (!isBasePubRow(row)) continue;
      pubs.push({ osmId: String(row[0]), name: String(row[1]), lat: Number(row[3]), lng: Number(row[4]) });
    }
  }
  return pubs;
}

function loadPlaceNodes(): PlaceNode[] {
  return (
    JSON.parse(readFileSync(path.join(ROOT, "data/osm/cities/place_nodes.json"), "utf8")) as {
      places: PlaceNode[];
    }
  ).places;
}

const basePubs = loadBasePubs();
const placeNodes = loadPlaceNodes();

describe("derived city Night Areas", () => {
  for (const cityId of DERIVED_AREA_CITIES) {
    describe(cityId, () => {
      const published = getNightAreasForCity(cityId as CityId);
      const rows = derivedAreaData.areas.filter((area) => area.cityId === cityId);

      it("re-derives the same areas from the committed base layer", () => {
        const derived = deriveCityAreas(cityId, defined(CITY_BOUNDS[cityId]), basePubs, placeNodes);
        expect(derived).toEqual(rows);
      });

      it("claims nothing the base layer does not state", () => {
        for (const area of published) {
          expect(area.transportAnchors).toEqual([]);
          expect(area.coverageStatus).toBe("discovered");
          expect(area.missingEvidence).toContain("price_coverage");
          expect(area.missingEvidence).toContain("transport_anchor");
          expect(area.recentSignals).toEqual([]);
          // Nothing here may reach route planning.
          expect(isNightAreaRouteReady(area)).toBe(false);
        }
      });

      it("shows the areas on Places and still says prices are coming", () => {
        expect(placesAreasForCity(cityId as CityId).map((area) => area.slug))
          .toEqual(rows.map((row) => row.slug));
        const row = placesCityRows().find((candidate) => candidate.cityId === cityId)!;
        expect(row.areaCount).toBe(rows.length);
        expect(placesPricesPill(row)).toBe("Prices coming");
        expect(getCityCapabilityProfile(cityId).prices.availability).toBe("unavailable");
      });
    });
  }
});
