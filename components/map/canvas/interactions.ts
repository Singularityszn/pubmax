import type * as maplibregl from "maplibre-gl";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { lngLatOf } from "@/lib/geo";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import type { Landmark } from "@/lib/landmarks";
import type { PoiCategory } from "@/lib/pois";
import type { ThingsToDoOpportunity } from "@/lib/citymcp/client";
import { londonVenueIdFromFeature } from "@/lib/londonVenueShards";
import { ukBasePubFromFeature, type UkBasePub } from "@/lib/ukBasePubs";
import { PIN_MIN_ZOOM } from "./buildScene";
import {
  CLUSTER_RIM_LAYERS,
  LANDMARK_INTERACTION_LAYERS,
  PUB_FIRST_LAYERS,
  UK_BASE_OVERVIEW_TAP_LAYERS,
} from "./clickHitPriority";
import { opportunityForFeature } from "./filters";
import { keepTappedPinAboveCard } from "./pinCardCamera";
import { pubHitOf } from "./pubHitPriority";
import { recordPubHitClick } from "./pubHitTrace";
import type { HoveredVenue } from "./types";
import { zoomIntoPubCluster } from "./zoomIntoPubCluster";
import { zoomIntoUkBaseOverview } from "./ukBaseOverviewLayers";
import type { useMapCamera } from "./useMapCamera";

type ActivePoi = { name: string; category: PoiCategory };

function clusterHitOf<T>(byLayer: ReadonlyMap<string, T>): T | undefined {
  for (const layer of ["clusters", ...CLUSTER_RIM_LAYERS] as const) {
    const hit = byLayer.get(layer);
    if (hit) return hit;
  }
  return undefined;
}

export { PUB_FIRST_LAYERS };

type ClickDeps = {
  selectLandmark: (landmark: Landmark | null) => void;
  setHoveredVenue: Dispatch<SetStateAction<HoveredVenue | null>>;
  setActivePoi: Dispatch<SetStateAction<ActivePoi | null>>;
  onVenueClickRef: MutableRefObject<(id: string, price?: string | null) => void>;
  onUkBasePubClickRef: MutableRefObject<((pub: UkBasePub, pinPrice?: string | null) => void) | undefined>;
  onRouteStopClickRef: MutableRefObject<(id: string) => void>;
  onTonightOpportunityClickRef: MutableRefObject<((op: ThingsToDoOpportunity) => void) | undefined>;
  cityLandmarksRef: MutableRefObject<Landmark[]>;
  tonightOpportunitiesRef: MutableRefObject<ThingsToDoOpportunity[]>;
  cinematic: ReturnType<typeof useMapCamera>["cinematic"];
};

// The card names the price its pin draws, recorded or estimate, and nothing
// else. Each list follows its layer's text-field: `priceLabel` for a curated
// pin, and the uk-base coalesce in buildScene for a base pin. A Spoons units
// label comes first there, and it is not a price, so that card names none.
function drawnPinPrice(labels: readonly unknown[]): string | null {
  const drawn = labels.find((label) => typeof label === "string" && label !== "");
  return typeof drawn === "string" && /^[£€]\d+(?:\.\d{2})?(?: |$)/.test(drawn) ? drawn : null;
}

function sayablePinPrice(properties: GeoJSON.GeoJsonProperties): string | null {
  return drawnPinPrice([properties?.priceLabel]);
}

/** The selected pill is larger than its pin, so a neighbour under the tap wins. */
const UK_BASE_TAP_LAYERS = ["uk-base-point", "uk-base-unnamed-point", "uk-base-pill-selected"] as const;

function sayableBasePinPrice(properties: GeoJSON.GeoJsonProperties): string | null {
  return drawnPinPrice([properties?.spoonsLabel, properties?.listedPriceLabel, properties?.estimateLabel]);
}

export function wireClickRouting(map: maplibregl.Map, deps: ClickDeps) {
  const {
    selectLandmark,
    setHoveredVenue,
    setActivePoi,
    onVenueClickRef,
    onUkBasePubClickRef,
    onRouteStopClickRef,
    onTonightOpportunityClickRef,
    cityLandmarksRef,
    tonightOpportunitiesRef,
    cinematic,
  } = deps;
  map.on("click", (event) => {
    const features = map.queryRenderedFeatures(event.point, {
      layers: PUB_FIRST_LAYERS.filter((id) => Boolean(map.getLayer(id))),
    });
    if (!features.length) return;

    const byLayer = new Map<string, (typeof features)[number]>();
    for (const feature of features) {
      const layerId = feature.layer?.id;
      if (typeof layerId === "string" && !byLayer.has(layerId)) {
        byLayer.set(layerId, feature);
      }
    }

    // Numbered route discs paint above pub symbols and own the tap.
    const stopHit = byLayer.get("route-stops");
    if (stopHit) {
      recordPubHitClick(event.point, features, stopHit);
      const id = stopHit.properties?.id;
      if (typeof id !== "string") return;
      selectLandmark(null);
      setActivePoi(null);
      onRouteStopClickRef.current(id);
      return;
    }

    // The selected layer redraws one pin with a larger hit box. When that box
    // overlaps another visible pin, use the ordinary layer's hit first so a
    // tap resolves to the pin under its point rather than the prior selection.
    const pubHit = pubHitOf(byLayer);
    recordPubHitClick(event.point, features, pubHit);
    if (pubHit) {
      const id = pubHit.properties?.id;
      if (typeof id !== "string") return;
      selectLandmark(null);
      setHoveredVenue(null);
      setActivePoi(null);
      onVenueClickRef.current(id, sayablePinPrice(pubHit.properties));
      const at = pubHit.geometry?.type === "Point" ? lngLatOf(pubHit.geometry.coordinates) : null;
      if (at) keepTappedPinAboveCard(map, at, cinematic);
      return;
    }

    const clusterHit = clusterHitOf(byLayer);
    if (clusterHit) {
      const clusterId = clusterHit.properties?.cluster_id;
      const center = lngLatOf((clusterHit.geometry as GeoJSON.Point).coordinates);
      if (center && typeof clusterId === "number") void zoomIntoPubCluster(map, clusterId, center, cinematic);
      return;
    }

    const overviewHit = UK_BASE_OVERVIEW_TAP_LAYERS.map((layer) => byLayer.get(layer)).find(Boolean);
    if (overviewHit) {
      const requestToken = nextCameraRequestToken();
      zoomIntoUkBaseOverview(map, overviewHit, PIN_MIN_ZOOM, (center, zoom) =>
        cinematic({ center, zoom, duration: 700 }, "cluster", "user", requestToken),
      );
      return;
    }

    // A London venue-layer place opens the same drawer a pub does, by its own
    // `venue-osm-` id; PubMap resolves the id to the cafe's or restaurant's
    // sheet. A feature with no such id answers nothing.
    const openLondonPlace = (id: string | null) => {
      if (!id) return;
      selectLandmark(null);
      setHoveredVenue(null);
      setActivePoi(null);
      onVenueClickRef.current(id);
    };

    // A Shoreditch pilot cafe.
    const cafeHit = byLayer.get("coffee-pilot-point");
    if (cafeHit) return openLondonPlace(londonVenueIdFromFeature(cafeHit));

    const baseHit = UK_BASE_TAP_LAYERS.map((layer) => byLayer.get(layer)).find(Boolean);
    if (baseHit) {
      const pub = ukBasePubFromFeature(baseHit);
      if (!pub) return;
      selectLandmark(null);
      setHoveredVenue(null);
      setActivePoi(null);
      onUkBasePubClickRef.current?.(pub, sayableBasePinPrice(baseHit.properties));
      keepTappedPinAboveCard(map, [pub.lng, pub.lat], cinematic);
      return;
    }

    // A London restaurant, drawn under the base pubs and so answered after them.
    const restaurantHit = byLayer.get("london-restaurant-point");
    if (restaurantHit) return openLondonPlace(londonVenueIdFromFeature(restaurantHit));

    const tonightHit = byLayer.get("tonight-point");
    if (tonightHit) {
      const opportunity = opportunityForFeature(
        tonightHit.properties as GeoJSON.GeoJsonProperties | undefined,
        tonightOpportunitiesRef.current,
      );
      if (!opportunity) return;
      selectLandmark(null);
      setHoveredVenue(null);
      setActivePoi(null);
      onTonightOpportunityClickRef.current?.(opportunity);
      return;
    }

    const landmarkHit = LANDMARK_INTERACTION_LAYERS
      .map((layer) => byLayer.get(layer))
      .find(Boolean);
    if (landmarkHit) {
      const id = landmarkHit.properties?.id;
      const landmark = cityLandmarksRef.current.find((item) => item.id === id);
      if (!landmark) return;
      setActivePoi(null);
      selectLandmark(landmark);
      cinematic({
        center: landmark.coordinates,
        zoom: Math.max(map.getZoom(), 13),
        pitch: 55,
        duration: 1100,
      }, "landmark", "user");
      return;
    }

    for (const layer of ["pois-dot", "pois-transport-major", "pois-transport-minor"] as const) {
      const poiHit = byLayer.get(layer);
      if (!poiHit) continue;
      const name = poiHit.properties?.name;
      const category = poiHit.properties?.category;
      if (typeof name !== "string" || typeof category !== "string") return;
      selectLandmark(null);
      setActivePoi({ name, category: category as PoiCategory });
      return;
    }
  });
}

type PointerDeps = {
  onVenuePrefetchRef: MutableRefObject<((id: string) => void) | undefined>;
  hoverCapableRef: MutableRefObject<boolean>;
  setHoveredVenue: Dispatch<SetStateAction<HoveredVenue | null>>;
};

// Press-start / hover intent warms venue detail so the sheet opens warm.
// Route stops are in the list because those pins are the same venue ids.
const PREFETCH_LAYERS = ["pubs-point", "pubs-price-pill", "route-stops"] as const;
const HOVER_LAYERS = [
  "pubs-point",
  "pubs-price-pill",
  "pubs-point-selected",
  "pubs-price-pill-selected",
] as const;
const POINTER_LAYERS = [
  ...HOVER_LAYERS,
  "clusters",
  ...CLUSTER_RIM_LAYERS,
  ...UK_BASE_OVERVIEW_TAP_LAYERS,
  "route-stops",
  "tonight-point",
  "coffee-pilot-point",
  "uk-base-pill-selected",
  "uk-base-point",
  "uk-base-unnamed-point",
  "london-restaurant-point",
  ...LANDMARK_INTERACTION_LAYERS,
  "pois-dot",
  "pois-transport-major",
  "pois-transport-minor",
] as const;

type PointerHits = ReadonlyMap<string, maplibregl.MapGeoJSONFeature>;

/** The top feature of each layer under a point, from one query. */
function hitsUnder(map: maplibregl.Map, point: maplibregl.Point, layers: readonly string[]): PointerHits {
  const drawn = layers.filter((id) => map.getLayer(id));
  const hits = new Map<string, maplibregl.MapGeoJSONFeature>();
  if (drawn.length === 0) return hits;
  for (const feature of map.queryRenderedFeatures(point, { layers: drawn })) {
    if (!hits.has(feature.layer.id)) hits.set(feature.layer.id, feature);
  }
  return hits;
}

/**
 * Hover card, pointer cursor and detail prefetch. MapLibre's own per-layer
 * listeners each query the map again on every pointer move, and a phone tap
 * sends a pointer move too, so all three read one query.
 */
export function wirePointer(
  map: maplibregl.Map,
  { onVenuePrefetchRef, hoverCapableRef, setHoveredVenue }: PointerDeps,
) {
  const prefetch = (hits: PointerHits, before?: PointerHits) => {
    for (const layer of PREFETCH_LAYERS) {
      const id = hits.get(layer)?.properties?.id;
      if (typeof id === "string" && !before?.has(layer)) onVenuePrefetchRef.current?.(id);
    }
  };
  let under: PointerHits = new Map();
  const follow = (hits: PointerHits, point?: maplibregl.Point) => {
    const before = under;
    under = hits;
    prefetch(hits, before);
    const pointing = hits.size > 0;
    if (pointing !== before.size > 0) map.getCanvas().style.cursor = pointing ? "pointer" : "";
    const [hovered] = HOVER_LAYERS.flatMap((layer) => hits.get(layer) ?? []).reverse();
    if (hovered && point) {
      const { id, name } = hovered.properties;
      if (hoverCapableRef.current && typeof id === "string" && typeof name === "string") {
        setHoveredVenue({ id, name, x: point.x, y: point.y });
      }
    } else if (HOVER_LAYERS.some((layer) => before.has(layer))) {
      setHoveredVenue(null);
    }
  };
  map.on("mousemove", (event) => follow(hitsUnder(map, event.point, POINTER_LAYERS), event.point));
  map.on("mouseout", () => follow(new Map()));
  const press = (event: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) =>
    prefetch(hitsUnder(map, event.point, PREFETCH_LAYERS));
  map.on("mousedown", press);
  map.on("touchstart", press);
}
