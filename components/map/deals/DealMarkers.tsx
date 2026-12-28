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

const POSITIONS: [number, number][] = [
  [0, 0], [0, -30], [0, 30], [-26, 0], [26, 0], [-22, -24], [22, -24], [-22, 24], [22, 24],
];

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
      const occupied = [...paintedPins(map, true).values()].map(({ coordinates, shape }) => {
        const { x, y } = map.project([coordinates[0]!, coordinates[1]!]);
        return { x, y, pill: shape === "pill" };
      });
      const { clientWidth, clientHeight } = map.getContainer();
      const placed = new Set<string>();
      for (const deal of live) {
        const { venueId, lng, lat, name } = deal.pub;
        if (placed.has(venueId)) continue;
        const { x, y } = map.project([lng, lat]);
        const offset = POSITIONS.find(([dx, dy]) => {
          const left = x + dx;
          const top = y + dy;
          return left >= 25 && left <= clientWidth - 25 && top >= 16 && top <= clientHeight - 16 &&
            !occupied.some((pin) => Math.abs(pin.x - left) < (pin.pill ? 49 : 33) && Math.abs(pin.y - top) < (pin.pill ? 27 : 22));
        });
        if (!offset) continue;
        occupied.push({ x: x + offset[0], y: y + offset[1], pill: true });
        placed.add(venueId);
        const marker = markers.get(venueId);
        if (marker) {
          const current = marker.getOffset();
          if (current.x !== offset[0] || current.y !== offset[1]) marker.setOffset(offset);
        } else {
          const link = document.createElement("a");
          link.className = "mapDealMarker";
          link.href = dealHref(deal);
          link.textContent = "Deal";
          link.title = `${name} · ${deal.title} · Until ${deal.end}`;
          link.setAttribute("aria-label", link.title);
          link.addEventListener("click", (event) => event.stopPropagation());
          markers.set(venueId, new Marker({ element: link, offset }).setLngLat([lng, lat]).addTo(map));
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
