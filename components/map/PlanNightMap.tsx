"use client";

import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { MAP_STYLES, OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { mapPixelRatio } from "@/components/map/canvas/webgl";
import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);

export type PlanNightPlace = { lat: number; lng: number; price: { label: string; className: string } | null; isPub: boolean };

/** The streets around the chosen start, behind the form. It cannot be moved. */
export default function PlanNightMap({ place }: { place: PlanNightPlace }) {
  const host = useRef<HTMLDivElement>(null);
  const { lat, lng, isPub } = place;
  const label = place.price?.label ?? "";
  const className = place.price?.className ?? "";

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const readTheme = () => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    let theme: "dark" | "light" = readTheme();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container, center: [lng, lat], zoom: isPub ? 15.5 : 14, style: MAP_STYLES[theme],
        interactive: false, pixelRatio: mapPixelRatio(),
        attributionControl: { compact: true, customAttribution: OSM_ATTRIBUTION },
      });
    } catch {
      return;
    }
    const credit = container.querySelector(".maplibregl-ctrl-attrib");
    credit?.classList.remove("maplibregl-compact-show");
    credit?.removeAttribute("open");
    // The start sits in the middle of the strip the sheet leaves open.
    const frame = () => {
      const sheet = container.closest(".planNight")?.querySelector(".planNight__sheet")?.getBoundingClientRect();
      if (!sheet) return;
      const bounds = container.getBoundingClientRect();
      const beside = sheet.width < bounds.width * 0.9;
      map.jumpTo({ center: [lng, lat], padding: {
        top: 0, left: 0,
        right: beside ? Math.max(0, bounds.right - sheet.left) : 0,
        bottom: beside ? 0 : Math.max(0, bounds.bottom - sheet.top),
      } });
    };
    frame();
    map.on("resize", frame);
    map.once("idle", () => { container.dataset.ready = "true"; });
    let marker: maplibregl.Marker | null = null;
    if (isPub) {
      const pin = document.createElement("span");
      pin.className = `planNight__pin ${className}`;
      pin.textContent = label;
      marker = new maplibregl.Marker({ element: pin, anchor: "center" }).setLngLat([lng, lat]).addTo(map);
    }
    const themes = new MutationObserver(() => {
      if (readTheme() === theme) return;
      theme = readTheme();
      map.setStyle(MAP_STYLES[theme]);
    });
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      themes.disconnect();
      marker?.remove();
      map.remove();
      delete container.dataset.ready;
    };
  }, [lat, lng, isPub, label, className]);

  return <div ref={host} className="planNight__streets maplibreMap" data-testid="plan-night-map" />;
}
