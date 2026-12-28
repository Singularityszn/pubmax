"use client";

import { useEffect } from "react";
import { Marker, type Map as PubMap } from "maplibre-gl";
import { offerSlotKey, type OfferSlot } from "@/lib/operatorOffers";
import { venueMapUrl } from "@/lib/venueMapUrl";

export function dealHref(deal: OfferSlot) {
  const { venueId, lat, lng } = deal.pub;
  return `${venueMapUrl(venueId)}&at=${lat},${lng}&offer=${offerSlotKey(deal)}`;
}

/** Keep the price below the badge and one tap target per pub, nearest first. */
export function DealMarkers({ map, live }: { map: PubMap; live: OfferSlot[] }) {
  useEffect(() => {
    const placed: { x: number; y: number; marker: Marker }[] = [];
    for (const deal of live) {
      const { lng, lat, name } = deal.pub;
      const { x, y } = map.project([lng, lat]);
      if (placed.some((p) => Math.abs(p.x - x) < 58 && Math.abs(p.y - y) < 52)) continue;
      const link = document.createElement("a");
      link.className = "mapDealMarker";
      link.href = dealHref(deal);
      link.textContent = "Deal";
      link.title = `${name} · ${deal.title} · Until ${deal.end}`;
      link.setAttribute("aria-label", link.title);
      link.addEventListener("click", (event) => event.stopPropagation());
      const marker = new Marker({ element: link, anchor: "bottom", offset: [0, -15] }).setLngLat([lng, lat]).addTo(map);
      placed.push({ x, y, marker });
      if (placed.length === 20) break;
    }
    return () => placed.forEach(({ marker }) => marker.remove());
  }, [map, live]);
  return null;
}
