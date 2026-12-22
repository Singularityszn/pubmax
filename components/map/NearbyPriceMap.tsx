"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { FALLBACK_STYLES, MAP_STYLES, OSM_ATTRIBUTION, STYLE_LOAD_TIMEOUT_MS } from "@/components/map/canvas/tokens";
import { Chip } from "@/components/ui/chip";
import { formatGbp } from "@/lib/formatGbp";
import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";
import type { NearbyOrigin, NearbyPint } from "@/lib/nearbyPints";
import { palRecommendationPinOffsets } from "@/lib/palRecommendationMap";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";

import { venueMapUrl } from "@/lib/venueMapUrl";

maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);

export default function NearbyPriceMap({ rows, center, onSearch, onUnavailable }: {
  rows: NearbyPint[];
  center: [number, number];
  onSearch: (point: NearbyOrigin) => void;
  onUnavailable: () => void;
}) {
  const initialCenter = useRef(center);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [searchReady, setSearchReady] = useState(false);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const readTheme = (): "dark" | "light" => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    let theme = readTheme();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        center: initialCenter.current,
        zoom: 15,
        pitch: 0,
        style: MAP_STYLES[theme],
        scrollZoom: false,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        attributionControl: { compact: true, customAttribution: OSM_ATTRIBUTION },
      });
    } catch {
      onUnavailable();
      return;
    }

    mapRef.current = map;
    map.on("moveend", () => setSearchReady(true));

    let fallback = false;
    let mapError = false;
    let timeout: ReturnType<typeof setTimeout>;
    const waitForStyle = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (fallback) return onUnavailable();
        fallback = true;
        mapError = false;
        map.setStyle(FALLBACK_STYLES[theme]);
        waitForStyle();
      }, STYLE_LOAD_TIMEOUT_MS);
    };
    map.on("error", () => { mapError = true; });
    map.on("idle", () => {
      if (!map.isStyleLoaded() || (mapError && map.queryRenderedFeatures().length === 0)) return;
      clearTimeout(timeout);
      if (!container.dataset.mapReady) {
        const credit = container.querySelector(".maplibregl-ctrl-attrib");
        credit?.classList.remove("maplibregl-compact-show");
        credit?.removeAttribute("open");
      }
      container.dataset.mapReady = "true";
    });
    waitForStyle();
    const observer = new MutationObserver(() => {
      if (readTheme() === theme) return;
      theme = readTheme();
      fallback = false;
      mapError = false;
      delete container.dataset.mapReady;
      map.setStyle(MAP_STYLES[theme]);
      waitForStyle();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      clearTimeout(timeout);
      observer.disconnect();
      mapRef.current = null;
      map.remove();
      delete container.dataset.mapReady;
    };
  }, [onUnavailable]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = new maplibregl.LngLatBounds();
    const markers = rows.map((row) => {
      bounds.extend([row.lng, row.lat]);
      const anchor = document.createElement("div");
      anchor.className = "nearbyMapAnchor";
      const leader = document.createElement("span");
      leader.setAttribute("aria-hidden", "true");
      const link = document.createElement("a");
      const price = formatGbp(row.price);
      link.className = `nearbyMapPin ${priceBandClass(priceBand(row.price, priceBandAreaForVenue(row.id, row)))}`;
      link.href = venueMapUrl(row.id);
      link.textContent = price;
      link.setAttribute("aria-label", `${row.name}, ${price}`);
      anchor.append(leader, link);
      const marker = new maplibregl.Marker({ element: anchor }).setLngLat([row.lng, row.lat]).addTo(map);
      return { marker, link, leader };
    });
    const first = rows[0];
    if (rows.length > 1) map.fitBounds(bounds, { padding: 45, maxZoom: 16, duration: 0 });
    else if (first) map.jumpTo({ center: [first.lng, first.lat], zoom: 15 });
    else map.jumpTo({ center });
    setSearchReady(false);
    const placePins = () => {
      const container = map.getContainer();
      const halfWidth = Math.max(0, ...markers.map(({ link }) => link.offsetWidth / 2));
      const halfHeight = Math.max(0, ...markers.map(({ link }) => link.offsetHeight / 2));
      const points = markers.map(({ marker }) => map.project(marker.getLngLat()));
      palRecommendationPinOffsets(points, {
        left: halfWidth + 4, right: container.clientWidth - halfWidth - 4,
        top: halfHeight + 4, bottom: container.clientHeight - halfHeight - 4,
      }).forEach(({ x, y }, index) => {
        const { link, leader } = markers[index]!;
        link.style.left = `${x}px`;
        link.style.top = `${y}px`;
        leader.style.width = `${Math.hypot(x, y)}px`;
        leader.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
      });
    };
    placePins();
    map.on("move", placePins);
    map.on("resize", placePins);
    return () => {
      map.off("move", placePins);
      map.off("resize", placePins);
      for (const { marker } of markers) marker.remove();
    };
  }, [center, rows]);

  return <>
    <div className="nearbyMap" ref={host} role="region" aria-label="Map of listed pint prices" />
    {searchReady ? <Chip onClick={() => {
      const map = mapRef.current;
      if (!map) return;
      const { lat, lng } = map.getCenter().wrap();
      onSearch({ lat, lng });
    }}>Search here</Chip> : null}
  </>;
}
