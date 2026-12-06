"use client";

// A gold ring round today's Golden Pint pin. A price pill gets a gold pill
// outline sized from the pill's own label, and a glass glyph gets a gold
// circle. Both sit under the pin layers and ignore placement, so they never
// change which pins are placed. They are drawn only while the map is drawing
// that pin: a pub folded into a cluster takes its ring with it.

import { useEffect, useRef } from "react";
import type * as maplibregl from "maplibre-gl";

import { PIN_MIN_ZOOM } from "@/components/map/canvas/buildScene";
import { paintedPins } from "@/components/map/canvas/paintedPins";
import { readTokens } from "@/components/map/canvas/tokens";

const SOURCE = "golden-pint";
const GLYPH_LAYER = "golden-pint-ring";
const PILL_LAYER = "golden-pint-pill";
const PILL_IMAGE = "golden-pint-pill-ring";
const PILL_SOURCE_LAYER = "pubs-price-pill";
const PIN_FLOOR_LAYERS = new Set(["pubs-drops-halo", "pubs-whatson-badge", "pubs-point", "pubs-price-pill"]);
const PILL_LAYOUT_KEYS = ["text-field", "text-font", "text-size", "text-letter-spacing"] as const;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// The outline image, drawn at 2x: a 3pt gold stroke round a rounded pill. Its
// content box sits INSET pt inside the outer edge, so the fit padding below
// is the gap from the label to the ring.
const SCALE = 2;
const RADIUS = 17 * SCALE;
const INSET = 6 * SCALE;
const SIZE = RADIUS * 2 + 4;

function pinFloor(map: maplibregl.Map): string | undefined {
  return map.getStyle()?.layers?.find((layer) => PIN_FLOOR_LAYERS.has(layer.id))?.id;
}

function pillRingImage(colour: string): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const stroke = 3 * SCALE;
  context.strokeStyle = colour;
  context.lineWidth = stroke;
  context.beginPath();
  context.roundRect(stroke / 2, stroke / 2, SIZE - stroke, SIZE - stroke, RADIUS - stroke / 2);
  context.stroke();
  return context.getImageData(0, 0, SIZE, SIZE);
}

function addLayers(map: maplibregl.Map): void {
  const gold = readTokens().amber;
  if (!map.getSource(SOURCE)) {
    map.addSource(SOURCE, { type: "geojson", data: EMPTY });
    drawn.delete(map);
  }
  if (!map.hasImage(PILL_IMAGE)) {
    const image = pillRingImage(gold);
    if (image) {
      map.addImage(PILL_IMAGE, image, {
        pixelRatio: SCALE,
        stretchX: [[RADIUS, SIZE - RADIUS]],
        stretchY: [[RADIUS, SIZE - RADIUS]],
        content: [INSET, INSET, SIZE - INSET, SIZE - INSET],
      });
    }
  }
  const floor = pinFloor(map);
  if (!map.getLayer(GLYPH_LAYER)) {
    map.addLayer({
      id: GLYPH_LAYER,
      type: "circle",
      source: SOURCE,
      minzoom: PIN_MIN_ZOOM,
      filter: ["!", ["get", "pill"]],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], PIN_MIN_ZOOM, 17, 16, 21],
        "circle-color": gold,
        "circle-opacity": 0.22,
        "circle-stroke-color": gold,
        "circle-stroke-width": 3,
        "circle-pitch-alignment": "viewport",
      },
    }, floor);
  }
  if (!map.getLayer(PILL_LAYER) && map.getLayer(PILL_SOURCE_LAYER)) {
    const layout: Record<string, unknown> = {};
    for (const key of PILL_LAYOUT_KEYS) {
      const value = map.getLayoutProperty(PILL_SOURCE_LAYER, key);
      if (value !== undefined) layout[key] = value;
    }
    map.addLayer({
      id: PILL_LAYER,
      type: "symbol",
      source: SOURCE,
      minzoom: PIN_MIN_ZOOM,
      filter: ["get", "pill"],
      layout: {
        ...layout,
        "icon-image": PILL_IMAGE,
        "icon-text-fit": "both",
        "icon-text-fit-padding": [8, 13, 8, 15],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      } as maplibregl.SymbolLayerSpecification["layout"],
      paint: { "text-opacity": 0 },
    }, floor);
  }
}

function placeLayers(map: maplibregl.Map): void {
  const floor = pinFloor(map);
  if (!floor) return;
  const order = map.getLayersOrder();
  for (const id of [GLYPH_LAYER, PILL_LAYER]) {
    if (order.indexOf(id) > order.indexOf(floor)) map.moveLayer(id, floor);
  }
}

function ringFeatures(map: maplibregl.Map, venueId: string | null): GeoJSON.FeatureCollection {
  if (!venueId) return EMPTY;
  const layers = ["pubs-price-pill-selected", "pubs-price-pill"].filter((id) => Boolean(map.getLayer(id)));
  const pill = layers.length
    ? map.queryRenderedFeatures({ layers }).find((feature) => feature.properties?.id === venueId)
    : undefined;
  if (pill && pill.geometry.type === "Point") {
    return { type: "FeatureCollection", features: [{ type: "Feature", properties: { ...pill.properties, pill: true }, geometry: pill.geometry }] };
  }
  const glyph = paintedPins(map).get(venueId);
  if (!glyph) return EMPTY;
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: { pill: false }, geometry: { type: "Point", coordinates: glyph.coordinates } }] };
}

// Writing the source makes the map go idle again, so an unchanged ring is not rewritten.
const drawn = new WeakMap<maplibregl.Map, string>();

function setRing(map: maplibregl.Map, data: GeoJSON.FeatureCollection): void {
  const key = JSON.stringify(data.features.map((feature) => [feature.properties?.pill, feature.geometry]));
  if (drawn.get(map) === key) return;
  const source = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  source.setData(data);
  drawn.set(map, key);
}

export default function GoldenPintRing({ map, venueId }: { map: maplibregl.Map; venueId: string | null }) {
  const venueRef = useRef(venueId);
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const draw = () => {
      if (map.isMoving()) return;
      try {
        addLayers(map);
        placeLayers(map);
        setRing(map, ringFeatures(map, venueRef.current));
      } catch {
        // The style is between loads. The next idle draws the ring.
      }
    };
    const clear = () => setRing(map, EMPTY);
    drawRef.current = draw;
    if (map.isStyleLoaded()) draw();
    map.on("idle", draw);
    map.on("movestart", clear);
    return () => {
      map.off("idle", draw);
      map.off("movestart", clear);
      drawRef.current = () => {};
      try {
        for (const id of [PILL_LAYER, GLYPH_LAYER]) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(SOURCE)) map.removeSource(SOURCE);
        if (map.hasImage(PILL_IMAGE)) map.removeImage(PILL_IMAGE);
        drawn.delete(map);
      } catch {
        // The map may already be gone.
      }
    };
  }, [map]);

  useEffect(() => {
    venueRef.current = venueId;
    drawRef.current();
  }, [venueId]);

  return null;
}
