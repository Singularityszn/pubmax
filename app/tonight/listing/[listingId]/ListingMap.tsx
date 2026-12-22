"use client";

import Link from "next/link";
import type { Route } from "next";
import { MapPin } from "lucide-react";
import { useEffect, useRef } from "react";
import { MAP_STYLES } from "@/lib/mapBasemapStyles";
import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";
import { PintPriceBadge } from "@/components/PriceBadge";
import "maplibre-gl/dist/maplibre-gl.css";

export default function ListingMap({ href, lat, lng, price, venueId }: {
  href: Route; lat: number; lng: number; price: number | null; venueId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let stopped = false;
    let map: import("maplibre-gl").Map | undefined;
    const theme = () => document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const appearance = new MutationObserver(() => map?.setStyle(MAP_STYLES[theme()]));
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void import("maplibre-gl").then((maplibre) => {
        if (stopped) return;
        maplibre.setWorkerUrl(MAPLIBRE_WORKER_URL);
        map = new maplibre.Map({
          container: element, style: MAP_STYLES[theme()], center: [lng, lat], zoom: 15,
          interactive: false, attributionControl: false,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        });
        appearance.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      }).catch(() => { /* The map link remains available without WebGL. */ });
    });
    observer.observe(element);
    return () => { stopped = true; observer.disconnect(); appearance.disconnect(); map?.remove(); };
  }, [lat, lng]);
  return <div className="listingMap">
    <div className="listingMapCanvas" ref={host} aria-hidden="true" />
    <Link<string> className="listingMapLink pressable" href={href} prefetch={false}>
      <span className="listingMapPin"><MapPin size={32} aria-hidden="true" />
        {price != null ? <PintPriceBadge priceGbp={price} venueId={venueId} place={{ lat, lng }} /> : null}
      </span>
      <span className="listingMapLabel">Open pub on map</span>
    </Link>
    <a className="listingMapCredit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
  </div>;
}
