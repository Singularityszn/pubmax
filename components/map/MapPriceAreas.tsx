"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type * as maplibregl from "maplibre-gl";

import PriceBadge from "@/components/PriceBadge";
import { formatPence } from "@/lib/formatGbp";
import { mapPriceAreas, shownMapPriceAreas, type MapPriceArea } from "@/lib/mapPriceAreas";
import { projectedItemIdsInViewport } from "@/lib/mapVenueList";
import { priceBand, priceBandAreaAt } from "@/lib/priceBand";
import { drawnUkBaseOverview, subscribeDrawnUkBaseOverview, type UkBaseOverviewPoint } from "@/lib/ukBaseOverview";

import "./mapSplitList.css";

type AreaMap = Pick<maplibregl.Map, "getContainer" | "project" | "on" | "off">;

const NO_POINTS: readonly UkBaseOverviewPoint[] = [];
const serverPoints = () => NO_POINTS;

/** The priced areas in the settled view, while the list has no pubs of its own to show. */
export function useMapPriceAreas(map: AreaMap | null, wanted: boolean): readonly MapPriceArea[] {
  const points = useSyncExternalStore(subscribeDrawnUkBaseOverview, drawnUkBaseOverview, serverPoints);
  const [move, setMove] = useState(0);
  useEffect(() => {
    if (!map || !wanted) return;
    const settled = () => setMove((count) => count + 1);
    map.on("moveend", settled);
    map.on("resize", settled);
    return () => {
      map.off("moveend", settled);
      map.off("resize", settled);
    };
  }, [map, wanted]);
  return useMemo(() => {
    // The camera is outside React, so each settled move asks the projection again.
    void move;
    if (!map || !wanted) return [];
    const container = map.getContainer();
    const inView = new Set(projectedItemIdsInViewport(
      points.map((point, index) => ({ id: String(index), point })),
      ({ point }) => map.project([point.lng, point.lat]),
      { width: container.clientWidth, height: container.clientHeight },
    ));
    return mapPriceAreas(points.filter((_, index) => inView.has(String(index))));
  }, [map, move, points, wanted]);
}

export default function MapPriceAreas({ areas, onSelect }: {
  areas: readonly MapPriceArea[];
  onSelect: (area: MapPriceArea) => void;
}) {
  return (
    <ul className="mapSplitListRows" aria-label="Areas with listed pints">
      {shownMapPriceAreas(areas).map((area) => (
        <li key={`${area.name}:${area.lat}:${area.lng}`}>
          <button type="button" className="mapSplitListRow" onClick={() => onSelect(area)}>
            <span className="mapSplitListRowMain">
              <span className="mapSplitListRowName">{area.name}</span>
              <span className="mapSplitListRowFacts">
                {area.priced.toLocaleString("en-GB")} {area.priced === 1 ? "pub" : "pubs"} nearby with a listed pint
              </span>
            </span>
            <span className="mapSplitListRowAside">
              <PriceBadge band={priceBand(area.pence / 100, priceBandAreaAt(area.lat, area.lng))}>
                from {formatPence(area.pence)}
              </PriceBadge>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
