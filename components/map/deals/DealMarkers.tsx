"use client";

import { useEffect } from "react";
import { Marker, type Map as PubMap } from "maplibre-gl";
import { paintedPins } from "@/components/map/canvas/paintedPins";
import { offerSlotKey, type OfferSlot } from "@/lib/operatorOffers";
import { venueMapUrl } from "@/lib/venueMapUrl";

export function dealHref(deal: OfferSlot) {
  const { venueId, lat, lng } = deal.pub;
  return `${venueMapUrl(venueId)}&at=${lat},${lng}&offer=${offerSlotKey(deal)}`;
}

/** Reserve space for every painted price before placing a badge, including prices at other pubs. */
export function DealMarkers({ map, live }: { map: PubMap; live: OfferSlot[] }) {
  useEffect(() => {
    const markers = new Map<string, Marker>();
    const clear = () => {
      markers.forEach((marker) => marker.remove());
      markers.clear();
    };
    const draw = () => {
      if (map.isMoving() || !map.getStyle()) return;
      const occupied: { x: number; y: number }[] = [...paintedPins(map, true).values()].map(({ coordinates }) =>
        map.project([coordinates[0]!, coordinates[1]!]));
      const { clientWidth, clientHeight } = map.getContainer();
      const placed = new Set<string>();
      for (const deal of live) {
        const { venueId, lng, lat, name } = deal.pub;
        if (placed.has(venueId)) continue;
        const { x, y } = map.project([lng, lat]);
        if (x < 26 || x > clientWidth - 26) continue;
        const offset = [-31, 0, 31].find((dy) => y + dy >= 16 && y + dy <= clientHeight - 16 &&
          !occupied.some((pin) => Math.abs(pin.x - x) < 52 && Math.abs(pin.y - y - dy) < 29));
        if (offset === undefined) continue;
        occupied.push({ x, y: y + offset });
        placed.add(venueId);
        if (!markers.has(venueId)) {
          const link = document.createElement("a");
          link.className = "mapDealMarker";
          link.href = dealHref(deal);
          link.textContent = "Deal";
          link.title = `${name} · ${deal.title} · Until ${deal.end}`;
          link.setAttribute("aria-label", link.title);
          link.addEventListener("click", (event) => event.stopPropagation());
          markers.set(venueId, new Marker({ element: link, offset: [0, offset] }).setLngLat([lng, lat]).addTo(map));
        } else if (markers.get(venueId)!.getOffset().y !== offset) {
          markers.get(venueId)!.setOffset([0, offset]);
        }
        if (placed.size === 20) break;
      }
      for (const [id, marker] of markers) {
        if (placed.has(id)) continue;
        marker.remove();
        markers.delete(id);
      }
    };
    draw();
    map.on("movestart", clear);
    map.on("idle", draw);
    return () => { map.off("movestart", clear); map.off("idle", draw); clear(); };
  }, [map, live]);
  return null;
}
